package expo.modules.iznikappupdater

import android.content.ClipData
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.File
import java.net.URI
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicBoolean
import java.util.zip.ZipFile
import javax.net.ssl.HttpsURLConnection

class UpdateRelease : Record {
  @Field val version: String = ""
  @Field val url: String = ""
  @Field val bytes: Long = 0
  @Field val sha256: String = ""
}

/** Public release downloads only. Never accepts arbitrary paths, hosts or APKs. */
class IznikAppUpdaterModule : Module() {
  private val downloading = AtomicBoolean(false)
  private var verified: Pair<File, UpdateRelease>? = null
  private var awaitingPermission = false
  private val context get() = requireNotNull(appContext.reactContext) { "Uygulama hazır değil." }

  override fun definition() = ModuleDefinition {
    Name("IznikAppUpdater")
    Events("downloadProgress", "installStatus")

    Function("installedVersion") { installed().versionName ?: "" }

    AsyncFunction("download") Coroutine { release: UpdateRelease ->
      check(downloading.compareAndSet(false, true)) { "Güncelleme zaten indiriliyor." }
      try {
        withContext(Dispatchers.IO) { download(release) }
      } finally {
        downloading.set(false)
      }
    }

    AsyncFunction("install") Coroutine { ->
      // Revalidate before handing a private file to Android, even on retry.
      withContext(Dispatchers.IO) { verifyReady() }
      withContext(Dispatchers.Main) { requestInstall() }
    }

    OnActivityEntersForeground {
      if (awaitingPermission) {
        awaitingPermission = false
        if (canInstall()) {
          // The file was verified before opening Settings and stays private.
          try {
            launchInstaller()
            sendEvent("installStatus", mapOf("status" to "installer-opened"))
          } catch (failure: Exception) {
            sendEvent("installStatus", mapOf("status" to "error", "message" to (failure.message ?: "Kurulum açılamadı.")))
          }
        } else {
          sendEvent("installStatus", mapOf("status" to "permission-denied", "message" to "Kurulum izni verilmedi. Yükle’ye dokunarak yeniden deneyebilirsiniz."))
        }
      }
    }
  }

  private suspend fun download(release: UpdateRelease) {
    ReleaseSafety.validateMetadata(release.version, release.url, release.bytes, release.sha256)
    verified = null
    val directory = File(context.cacheDir, "app-updates")
    check(directory.isDirectory || directory.mkdirs()) { "İndirme klasörü oluşturulamadı." }
    val partial = File(directory, "download.partial")
    val destination = File(directory, "update.apk")
    try {
      val connection = open(release.url)
      try {
        check(connection.responseCode == 200) { "Güncelleme indirilemedi. Lütfen yeniden deneyin." }
        val digest = MessageDigest.getInstance("SHA-256")
        var bytes = 0L
        var lastProgress = -1
        connection.inputStream.use { input -> partial.outputStream().use { output ->
          val buffer = ByteArray(64 * 1024)
          while (true) {
            currentCoroutineContext().ensureActive()
            val count = input.read(buffer)
            if (count < 0) break
            bytes += count
            check(bytes <= release.bytes) { "İndirilen dosyanın boyutu eşleşmiyor." }
            digest.update(buffer, 0, count)
            output.write(buffer, 0, count)
            val progress = (bytes * 100 / release.bytes).toInt()
            if (progress != lastProgress) {
              sendEvent("downloadProgress", mapOf("progress" to progress))
              lastProgress = progress
            }
          }
        } }
        ReleaseSafety.validateDownload(bytes, hex(digest.digest()), release.bytes, release.sha256)
      } finally { connection.disconnect() }
      validateApk(partial, release)
      check(!destination.exists() || destination.delete()) { "Eski güncelleme temizlenemedi." }
      check(partial.renameTo(destination)) { "Güncelleme kaydedilemedi." }
      verified = destination to release
    } finally { partial.delete() }
  }

  private fun verifyReady() {
    val (file, release) = verified ?: error("Önce güncellemeyi indirin.")
    check(file.isFile && file.length() == release.bytes) { "Güncelleme dosyası bulunamadı. Yeniden indirin." }
    val digest = MessageDigest.getInstance("SHA-256")
    file.inputStream().use { input ->
      val buffer = ByteArray(64 * 1024)
      while (true) {
        val count = input.read(buffer)
        if (count < 0) break
        digest.update(buffer, 0, count)
      }
    }
    check(hex(digest.digest()) == release.sha256) { "Güncelleme dosyası doğrulanamadı." }
    validateApk(file, release)
  }

  @Suppress("DEPRECATION")
  private fun installed(): PackageInfo = context.packageManager.getPackageInfo(context.packageName, signatureFlags())

  @Suppress("DEPRECATION")
  private fun signatureFlags() = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES

  @Suppress("DEPRECATION")
  private fun validateApk(file: File, release: UpdateRelease) {
    val archive = context.packageManager.getPackageArchiveInfo(file.absolutePath, signatureFlags())
      ?: error("İndirilen dosya geçerli bir APK değil.")
    val current = installed()
    check(archive.packageName == context.packageName) { "Güncelleme bu uygulamaya ait değil." }
    fun code(info: PackageInfo) = if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
    check(archive.versionName == release.version && code(archive) > code(current)) {
      "Güncellemenin sürümü yüklü uygulamadan yeni değil."
    }
    fun signatures(info: PackageInfo): Set<String> =
      (if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures)
        .orEmpty().map { hex(MessageDigest.getInstance("SHA-256").digest(it.toByteArray())) }.toSet()
    val trusted = signatures(current)
    check(trusted.isNotEmpty() && trusted == signatures(archive)) {
      "Güncellemenin imza anahtarı bu kurulumla eşleşmiyor. Lütfen yöneticinize başvurun. Uygulamayı kaldırmayın."
    }
    ZipFile(file).use { zip ->
      val libraries = zip.entries().asSequence().map { it.name }.filter { it.startsWith("lib/") && it.endsWith(".so") }.toList()
      check(libraries.isEmpty() || Build.SUPPORTED_ABIS.any { abi -> libraries.any { it.startsWith("lib/$abi/") } }) {
        "Bu güncelleme cihazınızın işlemcisiyle uyumlu değil. Lütfen yöneticinize başvurun."
      }
    }
  }

  private fun canInstall() = Build.VERSION.SDK_INT < 26 || context.packageManager.canRequestPackageInstalls()

  private fun requestInstall(): String {
    if (!canInstall()) {
      val activity = appContext.currentActivity ?: error("Kurulum için uygulamayı öne getirin.")
      awaitingPermission = true
      try {
        activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}")))
      } catch (failure: Exception) {
        awaitingPermission = false
        error("Android kurulum izinleri açılamadı. Lütfen uygulama ayarlarını kontrol edin.")
      }
      return "permission-required"
    }
    launchInstaller()
    return "installer-opened"
  }

  private fun launchInstaller() {
    val file = verified?.first ?: error("Önce güncellemeyi indirin.")
    check(file.isFile) { "Güncelleme dosyası bulunamadı. Yeniden indirin." }
    val activity = appContext.currentActivity ?: error("Kurulum için uygulamayı öne getirin.")
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.updates", file)
    val intent = Intent(Intent.ACTION_VIEW).setDataAndType(uri, "application/vnd.android.package-archive")
      .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      .apply { clipData = ClipData.newRawUri("update", uri) }
    try { activity.startActivity(intent) }
    catch (failure: Exception) { error("Android kurulum ekranı açılamadı. Lütfen yeniden deneyin.") }
  }

  private fun hex(bytes: ByteArray) = bytes.joinToString("") { "%02x".format(it) }

  private fun open(url: String): HttpsURLConnection {
    var next = URI(url)
    repeat(6) {
      ReleaseSafety.validateAddress(next)
      val connection = (next.toURL().openConnection() as HttpsURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 15_000
        readTimeout = 30_000
        setRequestProperty("Accept", "application/octet-stream")
        setRequestProperty("User-Agent", "Iznik-Android-Updater")
      }
      try {
        if (connection.responseCode !in listOf(301, 302, 303, 307, 308)) return connection
        next = next.resolve(connection.getHeaderField("Location") ?: error("İndirme adresi geçersiz."))
      } catch (failure: Exception) { connection.disconnect(); throw failure }
      connection.disconnect()
    }
    error("İndirme çok fazla yönlendirildi.")
  }
}

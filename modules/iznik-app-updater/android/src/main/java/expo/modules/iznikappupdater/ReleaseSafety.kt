package expo.modules.iznikappupdater

import java.net.URI

internal object ReleaseSafety {
  fun validateMetadata(version: String, url: String, bytes: Long, sha256: String) {
    require(version.matches(Regex("(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)")) &&
      url == "https://github.com/osmankamilcil/iznik-sales/releases/download/v$version/app-release.apk" &&
      bytes in 1..200L * 1024 * 1024 && sha256.matches(Regex("[a-f0-9]{64}"))) {
      "Güvenilir bir güncelleme bulunamadı."
    }
  }

  fun validateDownload(bytes: Long, hash: String, expectedBytes: Long, expectedHash: String) {
    check(bytes == expectedBytes && hash == expectedHash) {
      "Güncelleme dosyası doğrulanamadı. Lütfen yeniden indirin."
    }
  }

  fun validateAddress(uri: URI) {
    check(uri.scheme == "https" && uri.userInfo == null && uri.port in listOf(-1, 443) &&
      uri.host in setOf("github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com")) {
      "Güvenilir olmayan indirme adresi engellendi."
    }
  }
}

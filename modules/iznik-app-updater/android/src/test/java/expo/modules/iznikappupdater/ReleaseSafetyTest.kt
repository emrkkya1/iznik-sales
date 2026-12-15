package expo.modules.iznikappupdater

import java.net.URI
import org.junit.Assert.assertThrows
import org.junit.Test

class ReleaseSafetyTest {
  private val hash = "a".repeat(64)
  private val url = "https://github.com/osmankamilcil/iznik-sales/releases/download/v1.1.6/app-release.apk"

  @Test fun acceptsCanonicalRelease() {
    ReleaseSafety.validateMetadata("1.1.6", url, 48_000_000, hash)
    ReleaseSafety.validateDownload(10, hash, 10, hash)
  }

  @Test fun rejectsOtherRepositoriesAndFiles() {
    for (other in listOf(url.replace("osmankamilcil", "emrkkya1"), url.replace("app-release.apk", "debug.apk"), "$url?token=secret")) {
      assertThrows(IllegalArgumentException::class.java) { ReleaseSafety.validateMetadata("1.1.6", other, 100, hash) }
    }
  }

  @Test fun rejectsMalformedMetadata() {
    for (version in listOf("01.1.6", "1.1.6-beta", "../../update")) {
      assertThrows(IllegalArgumentException::class.java) { ReleaseSafety.validateMetadata(version, url, 100, hash) }
    }
    for (bytes in listOf(0L, -1L, 200L * 1024 * 1024 + 1)) {
      assertThrows(IllegalArgumentException::class.java) { ReleaseSafety.validateMetadata("1.1.6", url, bytes, hash) }
    }
    assertThrows(IllegalArgumentException::class.java) { ReleaseSafety.validateMetadata("1.1.6", url, 100, "invalid") }
  }

  @Test fun rejectsIncompleteOrCorruptDownloads() {
    assertThrows(IllegalStateException::class.java) { ReleaseSafety.validateDownload(9, hash, 10, hash) }
    assertThrows(IllegalStateException::class.java) { ReleaseSafety.validateDownload(10, "b".repeat(64), 10, hash) }
  }

  @Test fun acceptsOnlyHttpsGithubRedirects() {
    for (host in listOf("github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com")) {
      ReleaseSafety.validateAddress(URI("https://$host/update.apk"))
    }
    for (address in listOf("http://github.com/update.apk", "https://github.com.evil.test/update.apk", "https://user@github.com/update.apk", "https://github.com:8443/update.apk", "file:///tmp/update.apk")) {
      assertThrows(IllegalStateException::class.java) { ReleaseSafety.validateAddress(URI(address)) }
    }
  }
}

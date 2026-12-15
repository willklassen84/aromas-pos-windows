import java.util.Base64

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val signingBase64 = System.getenv("ANDROID_KEYSTORE_BASE64")
val signingStorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
val signingKeyAlias = System.getenv("ANDROID_KEY_ALIAS")
val signingKeyPassword = System.getenv("ANDROID_KEY_PASSWORD")
val signingFile = rootProject.file("build/secure/aromas-release.jks")

if (!signingBase64.isNullOrBlank()) {
    signingFile.parentFile.mkdirs()
    signingFile.writeBytes(Base64.getDecoder().decode(signingBase64))
}

android {
    namespace = "com.aromas.waiter"
    compileSdk = 35
    defaultConfig {
        applicationId = "com.aromas.waiter"
        minSdk = 26
        targetSdk = 28
        versionCode = 2
        versionName = "1.1.0"
    }
    signingConfigs {
        create("release") {
            if (!signingBase64.isNullOrBlank()) {
                storeFile = signingFile
                storePassword = signingStorePassword
                keyAlias = signingKeyAlias
                keyPassword = signingKeyPassword
            }
        }
    }
    buildTypes {
        getByName("release") {
            if (signingBase64.isNullOrBlank() || signingStorePassword.isNullOrBlank() ||
                signingKeyAlias.isNullOrBlank() || signingKeyPassword.isNullOrBlank()) {
                throw GradleException("Android release signing secrets are missing. Configure ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD, ANDROID_KEY_ALIAS and ANDROID_KEY_PASSWORD in GitHub Actions.")
            }
            signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

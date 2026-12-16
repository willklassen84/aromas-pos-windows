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
        versionCode = 5
        versionName = "1.4.0"
    }
    signingConfigs {
        create("release") {
            if (!signingBase64.isNullOrBlank() && !signingStorePassword.isNullOrBlank() &&
                !signingKeyAlias.isNullOrBlank() && !signingKeyPassword.isNullOrBlank()) {
                storeFile = signingFile
                storePassword = signingStorePassword
                keyAlias = signingKeyAlias
                keyPassword = signingKeyPassword
            }
        }
    }
    buildTypes {
        getByName("release") {
            if (!signingBase64.isNullOrBlank() && !signingStorePassword.isNullOrBlank() &&
                !signingKeyAlias.isNullOrBlank() && !signingKeyPassword.isNullOrBlank()) {
                signingConfig = signingConfigs.getByName("release")
            }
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

dependencies {
    implementation("androidx.core:core:1.15.0")
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
}

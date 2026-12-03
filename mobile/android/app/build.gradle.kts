import java.util.Properties

plugins {
    id("com.android.application")
}

val keystoreProperties = Properties().apply {
    val file = rootProject.file("keystore.properties")
    if (file.exists()) {
        file.inputStream().use { load(it) }
    }
}

val keystoreFile = System.getenv("SMETA_KEYSTORE_PATH")
    ?: keystoreProperties.getProperty("storeFile")
val keystorePassword = System.getenv("SMETA_KEYSTORE_PASSWORD")
    ?: keystoreProperties.getProperty("storePassword")
val keyAliasValue = System.getenv("SMETA_KEY_ALIAS")
    ?: keystoreProperties.getProperty("keyAlias")
val keyPasswordValue = System.getenv("SMETA_KEY_PASSWORD")
    ?: keystoreProperties.getProperty("keyPassword")

val appHost = (project.findProperty("smetaAppHost") as String?)
    ?: "smeta.example.ru"
val appVersionCode = ((project.findProperty("smetaVersionCode") as String?) ?: "1").toInt()
val appVersionName = (project.findProperty("smetaVersionName") as String?) ?: "1.0.0"

android {
    namespace = "ru.smeta.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "ru.smeta.app"
        minSdk = 23
        targetSdk = 36
        versionCode = appVersionCode
        versionName = appVersionName
        manifestPlaceholders["appHost"] = appHost
    }

    signingConfigs {
        if (
            keystoreFile != null &&
            keystorePassword != null &&
            keyAliasValue != null &&
            keyPasswordValue != null
        ) {
            create("release") {
                storeFile = rootProject.file(keystoreFile)
                storePassword = keystorePassword
                keyAlias = keyAliasValue
                keyPassword = keyPasswordValue
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    implementation("com.google.androidbrowserhelper:androidbrowserhelper:2.8.0")
}

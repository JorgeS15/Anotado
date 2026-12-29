import java.io.File

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The app's version follows the server's (server/package.json), e.g. 1.2.0 -> versionCode 10200.
val appVersion: String = Regex("\"version\"\\s*:\\s*\"([^\"]+)\"")
    .find(File(rootDir, "../server/package.json").readText())!!.groupValues[1]
val (major, minor, patch) = appVersion.split(".").map { it.takeWhile(Char::isDigit).toInt() }

// Release signing comes from the CI (see .github/workflows/docker.yml); without it the release build is unsigned.
val keystoreFile = providers.gradleProperty("anotadoKeystore").orNull

android {
    namespace = "io.github.jorges15.anotado"
    compileSdk = 36

    defaultConfig {
        applicationId = "io.github.jorges15.anotado"
        minSdk = 24
        targetSdk = 35
        versionCode = major * 10000 + minor * 100 + patch
        versionName = appVersion
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    val offlineDir = rootProject.file("../web/dist-android")
    sourceSets["main"].assets.srcDir(offlineDir)
    tasks.named("preBuild").configure {
        doFirst {
            check(offlineDir.resolve("index.html").isFile) {
                "Run npm ci and npm run build:android in web/ before building the APK."
            }
        }
    }

    signingConfigs {
        if (keystoreFile != null) {
            create("release") {
                storeFile = file(keystoreFile)
                storePassword = providers.gradleProperty("anotadoKeystorePassword").get()
                keyAlias = providers.gradleProperty("anotadoKeyAlias").getOrElse("anotado")
                keyPassword = providers.gradleProperty("anotadoKeyPassword")
                    .orElse(providers.gradleProperty("anotadoKeystorePassword")).get()
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (keystoreFile != null) signingConfig = signingConfigs.getByName("release")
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
    implementation("androidx.core:core:1.12.0")
    implementation("androidx.work:work-runtime-ktx:2.10.1")
    implementation("androidx.biometric:biometric:1.1.0")
    implementation("androidx.webkit:webkit:1.12.1")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test:core:1.6.1")
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
}

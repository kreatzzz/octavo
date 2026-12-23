plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "io.github.kreatzzz.octavo"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        applicationId = "io.github.kreatzzz.octavo"
        minSdk = 28
        targetSdk = 37
        versionCode = 1
        versionName = "0.1.0"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // The release key lives outside the repo and reaches CI as secrets.
    val keystore = providers.environmentVariable("OCTAVO_KEYSTORE").orNull
    if (keystore != null) {
        signingConfigs.create("release") {
            storeFile = file(keystore)
            storePassword = providers.environmentVariable("OCTAVO_KEYSTORE_PASSWORD").get()
            keyAlias = "octavo"
            keyPassword = storePassword
        }
    }

    buildTypes {
        debug { applicationIdSuffix = ".debug" }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    // MuPDF is large, so releases come per processor, with one file for all of them as well.
    splits.abi {
        isEnable = gradle.startParameter.taskNames.any { "Release" in it }
        reset()
        include("arm64-v8a", "x86_64")
        isUniversalApk = true
    }

    buildFeatures { compose = true; buildConfig = true }
    // The shared renderers are built by Bun into renderers/dist.
    sourceSets["main"].assets.directories.add("../../renderers/dist")
    // The generated test files travel inside the test app.
    sourceSets["androidTest"].assets.directories.add("../../fixtures/out")
    packaging { resources.excludes += "META-INF/{AL2.0,LGPL2.1,DEPENDENCIES,LICENSE*,NOTICE*}" }
    androidResources { noCompress += listOf("wasm") }
}

dependencies {
    implementation(platform(libs.compose.bom))
    implementation(libs.compose.material3)
    implementation(libs.compose.ui)
    implementation(libs.activity.compose)
    implementation(libs.core.ktx)
    implementation(libs.lifecycle.viewmodel)
    implementation(libs.lifecycle.runtime)
    implementation(libs.media3.exoplayer)
    implementation(libs.media3.ui)
    implementation(libs.mupdf)
    implementation(libs.exifinterface)
    implementation(libs.print)
    implementation(libs.commons.compress)
    implementation(libs.xz)
    testImplementation(libs.junit)
    androidTestImplementation(libs.androidx.junit)
    androidTestImplementation(libs.androidx.runner)
    androidTestImplementation(libs.uiautomator)
}

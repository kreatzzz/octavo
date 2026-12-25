plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.compose)
}

android {
    namespace = "io.github.kreatzzz.octavo"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        // The test of what opens which file needs a second app that opens the same ones.
        val other = providers.gradleProperty("octavo.other").isPresent
        applicationId = if (other) "io.github.kreatzzz.other" else "io.github.kreatzzz.octavo"
        manifestPlaceholders["label"] = if (other) "Other Reader" else "@string/app_name"
        minSdk = 28
        targetSdk = 37
        // The update tests build an older and a newer Octavo from the same code.
        versionCode = providers.gradleProperty("octavo.code").orNull?.toInt() ?: 5
        versionName = providers.gradleProperty("octavo.version").orNull ?: "0.1.4"
        // Where updates are looked for. Only the tests point this at the computer they run on.
        val testUpdates = providers.gradleProperty("octavo.updates").orNull
        buildConfigField("String", "UPDATE_LIST", "\"${testUpdates?.plus("/android.json") ?: "https://raw.githubusercontent.com/kreatzzz/octavo/updates/android.json"}\"")
        buildConfigField("String", "UPDATE_FILES", "\"${testUpdates ?: "https://github.com/kreatzzz/octavo/releases/download"}\"")
        buildConfigField("boolean", "UPDATE_TEST", "${testUpdates != null}")
        manifestPlaceholders["cleartext"] = testUpdates != null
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
        debug {
            applicationIdSuffix = ".debug"
            // Lets the test of documents that ask for the internet see plain requests too.
            manifestPlaceholders["cleartext"] = true
        }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release")
        }
    }

    // The same app twice. "github" looks for its own updates. "store" is for Google Play and other stores, and can't go online.
    flavorDimensions += "from"
    productFlavors {
        create("github") { dimension = "from"; isDefault = true }
        create("store") { dimension = "from" }
    }

    // MuPDF is large, so releases come per processor, with one file for all of them as well.
    splits.abi {
        isEnable = gradle.startParameter.taskNames.any { it.startsWith("assemble") && "Release" in it }
        reset()
        include("arm64-v8a", "x86_64")
        isUniversalApk = true
    }

    // A list only Google can read has no place in an open app.
    dependenciesInfo { includeInApk = false; includeInBundle = false }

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

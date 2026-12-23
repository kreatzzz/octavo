pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode = RepositoriesMode.FAIL_ON_PROJECT_REPOS
    repositories {
        google()
        mavenCentral()
        maven("https://maven.ghostscript.com") { content { includeGroup("com.artifex.mupdf") } }
    }
}
rootProject.name = "octavo"
include(":app")

pluginManagement {
    repositories { google(); mavenCentral(); gradlePluginPortal() }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
        // Google's Home APIs SDK is a download, not on a server, and not ours to publish: see README.
        maven("google-home-sdk") { content { includeModuleByRegex("com\\.google\\.android\\.gms", "play-services-home.*") } }
    }
}
rootProject.name = "HomeRemote"
include(":app")

pluginManagement {
    repositories {
        google()
        maven("https://repo1.maven.org/maven2")
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        maven("https://repo1.maven.org/maven2")
    }
}
rootProject.name = "markdown-wysiwyg-native-tests"
include(":prose", ":reflow-agent")

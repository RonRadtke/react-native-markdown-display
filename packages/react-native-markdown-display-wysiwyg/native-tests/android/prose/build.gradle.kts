import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import org.jetbrains.kotlin.gradle.tasks.KotlinCompile

// Compiles the add-on's React Native independent Kotlin sources where they lie (../../../android, everything but the
// ViewManager, which needs react-android) and runs the JVM tests on layoutlib through Paparazzi.
plugins {
    id("com.android.library")
    id("org.jetbrains.kotlin.android")
    id("app.cash.paparazzi")
}

val addonSources: File = file("../../../android/src/main/java")
val viewManager = "**/MarkdownProseViewManager.kt"
val plannerFixtures: File = file("../../../test-fixtures/planner-fixtures.json").canonicalFile
// Written by ../../gen-corpora.sh from the TypeScript reference; not committed.
val corpus: File = rootProject.file("../build/corpus/android").canonicalFile
// Counts reflows of DynamicLayout in every test JVM (../reflow-agent); its counters jar lies beside it.
val reflowAgent: File = rootProject.file("reflow-agent/build/libs/reflow-agent.jar")
val reflowCounters: File = rootProject.file("reflow-agent/build/libs/reflow-counters.jar")

android {
    namespace = "com.ronradtke.markdownwysiwyg"
    compileSdk = 36
    buildToolsVersion = "36.0.0"
    defaultConfig { minSdk = 24 }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets {
        getByName("main") { java.srcDir(addonSources) }
    }
    testOptions {
        unitTests {
            isIncludeAndroidResources = true
            all {
                it.inputs.file(plannerFixtures).withPropertyName("plannerFixtures")
                it.inputs.files(fileTree(corpus)).withPropertyName("corpus")
                it.doFirst {
                    if (!corpus.resolve("fuzz-corpus.json").isFile) throw GradleException("No corpus in $corpus: run `sh gen-corpora.sh` in native-tests first.")
                }
                it.systemProperty("addon.out", rootProject.layout.projectDirectory.dir("out").asFile.absolutePath)
                it.systemProperty("addon.fixtures", plannerFixtures.path)
                it.systemProperty("addon.corpus", corpus.path)
                it.dependsOn(":reflow-agent:jar")
                it.inputs.file(reflowAgent).withPropertyName("reflowAgent")
                it.inputs.file(reflowCounters).withPropertyName("reflowCounters")
                it.jvmArgs("-javaagent:" + reflowAgent.path)
                it.maxHeapSize = "3g"
                it.testLogging {
                    events("passed", "failed", "skipped")
                    showStandardStreams = true
                    exceptionFormat = org.gradle.api.tasks.testing.logging.TestExceptionFormat.FULL
                }
            }
        }
    }
}

kotlin { compilerOptions { jvmTarget.set(JvmTarget.JVM_17) } }

tasks.withType<KotlinCompile>().configureEach { exclude(viewManager) }

// The compiled add-on sources must stay free of React Native: fail if one of them mentions com.facebook.
val checkNoReactNativeImports by tasks.registering {
    val sources = fileTree(addonSources) {
        include("**/*.kt")
        exclude(viewManager)
    }
    inputs.files(sources)
    doLast {
        val offenders = sources.files.filter { it.readText().contains("com.facebook") }
        if (offenders.isNotEmpty()) throw GradleException("React Native import in ${offenders.joinToString()}")
        if (sources.isEmpty) throw GradleException("No add-on sources in $addonSources")
    }
}
tasks.named("preBuild") { dependsOn(checkNoReactNativeImports) }

dependencies {
    implementation("androidx.appcompat:appcompat:1.7.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("com.google.code.gson:gson:2.11.0")
}

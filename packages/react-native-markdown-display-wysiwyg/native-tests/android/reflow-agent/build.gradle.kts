// A java agent for the tests of :prose. It counts DynamicLayout.reflow and the callbacks of DynamicLayout's
// ChangeWatcher (in layoutlib's framework classes), so a test can assert how often an edit re-lays out text.
// Two jars: the agent with ASM inside, and the counters, which the agent puts on the boot class path so that the
// instrumented framework classes and the tests see the same counters.
plugins {
    java
}

java {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
}

dependencies {
    implementation("org.ow2.asm:asm:9.8")
}

val countersJar by tasks.registering(Jar::class) {
    archiveFileName.set("reflow-counters.jar")
    from(sourceSets.main.get().output) { include("reflowagent/Counters*") }
}

tasks.jar {
    archiveFileName.set("reflow-agent.jar")
    exclude("reflowagent/Counters*")
    from(configurations.runtimeClasspath.map { jars -> jars.map { zipTree(it) } }) { exclude("META-INF/**", "module-info.class") }
    // Boot-Class-Path is resolved against the agent jar's own directory.
    manifest { attributes("Premain-Class" to "reflowagent.Agent", "Boot-Class-Path" to "reflow-counters.jar") }
    dependsOn(countersJar)
}

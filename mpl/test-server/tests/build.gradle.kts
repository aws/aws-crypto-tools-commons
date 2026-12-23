// The single MPL TestServer Tests suite.
// No main source set: the harness IS the tests.
plugins {
    `java`
}

repositories {
    mavenCentral()
}

val smithyJavaVersion: String by project
val junitVersion: String by project

dependencies {
    // --- The one generated Java Test_Client -------------------------------
    // Consumed from the ../client-java included build; this is the only client
    // the Tests use.
    testImplementation("aws.cryptography.mpl.testserver:mpl-test-server-client-java")

    // --- Shared TestServer test-support ------------------------------------
    // Feature gates, endpoint registry, generic TestServerClientCache. The
    // MPL-local MplTestServerClients wraps it with the generated client type.
    testImplementation("aws.cryptography.testserver:commons-test-server-tests-support")

    // --- Client runtime: rpcv2Cbor protocol + JDK HTTP transport -----------
    // client-java exposes these as `implementation`, so declare them here for
    // compile access to the client builder, protocol, and transport types.
    testImplementation("software.amazon.smithy.java:client-core:$smithyJavaVersion")
    testImplementation("software.amazon.smithy.java:client-rpcv2-cbor:$smithyJavaVersion")
    testImplementation("software.amazon.smithy.java:client-http:$smithyJavaVersion")

    // --- MockKms: parses the KMS JSON requests it receives -----------------
    testImplementation("com.fasterxml.jackson.core:jackson-databind:2.17.2")

    // --- MockKmsMatchesRealKmsTest: calls real KMS and MockKms directly ------
    testImplementation("software.amazon.awssdk:kms:2.59.9")

    // --- Test frameworks ----------------------------------------------------
    testImplementation("org.junit.jupiter:junit-jupiter-api:$junitVersion")
    testImplementation("org.junit.jupiter:junit-jupiter-params:$junitVersion")
    testRuntimeOnly("org.junit.jupiter:junit-jupiter-engine:$junitVersion")
}

tasks.withType<Test>().configureEach {
    // FeatureGateLog writes every feature-gate decision here, next to the
    // JUnit XML, so the uploaded reports show which features each run needed.
    systemProperty(
        "testserver.featureGateLog",
        layout.buildDirectory.file("test-results/feature-gate-log.jsonl").get().asFile.path,
    )
    // Fuzz writes each random example here when TESTSERVER_FUZZ is set.
    systemProperty(
        "testserver.fuzzLog",
        layout.buildDirectory.file("test-results/fuzz-log.jsonl").get().asFile.path,
    )
    // TestRunLog writes each test's calls to its servers here, for the dashboard's run pages.
    // JUnit finds TestRunLog, the extension that writes them, by autodetection.
    systemProperty(
        "testserver.testRuns",
        layout.buildDirectory.dir("test-results/test-runs").get().asFile.path,
    )
    systemProperty("junit.jupiter.extensions.autodetection.enabled", "true")
    // StatefulRunLog writes each stateful test run here, for the dashboard's Stateful runs page.
    systemProperty(
        "testserver.statefulRuns",
        layout.buildDirectory.dir("test-results/stateful-runs").get().asFile.path,
    )
    useJUnitPlatform {
        includeEngines("junit-jupiter")
        // TESTSERVER_EXCLUDE_TAGS=real-kms leaves out the tests that call real KMS.
        System.getenv("TESTSERVER_EXCLUDE_TAGS")?.split(",")?.filter { it.isNotBlank() }?.let {
            excludeTags(*it.toTypedArray())
        }
    }
    // Pass through the shared runner-emitted runtime configuration
    // (targets/features/featureCatalog/knownBugs/referenceImplementation).
    systemProperties(
        System.getProperties()
            .stringPropertyNames()
            .filter { it.startsWith("testserver.") }
            .associateWith { System.getProperty(it) }
    )
    testLogging {
        events("passed", "skipped", "failed")
        showStandardStreams = true
    }
}

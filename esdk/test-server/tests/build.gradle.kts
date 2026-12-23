// The single ESDK TestServer `Tests` suite (Requirement 7.1).
//
// This module contains exactly one definition of the Tests. It drives every
// Language_Server exclusively through the ONE generated Java Test_Client
// (Requirement 1.6); it never regenerates a client and never contains a
// per-language client. Target endpoints come from runtime configuration only,
// so pointing the Tests at a different Language_Server is a configuration change
// with no change to the Tests definition (Requirements 7.2, 7.3).
//
// There is no `main` source set: the harness IS the tests (Requirement 13.5).
plugins {
    `java`
}

repositories {
    mavenCentral()
}

// smithy-java 1.x baselines on Java 21. Build/run with a JDK 21+ (set JAVA_HOME
// to a JDK 21 or newer when invoking Gradle), mirroring the client and server
// modules. No toolchain is pinned so the configured JDK 21+ is used.

val smithyJavaVersion: String by project
val jqwikVersion: String by project
val junitVersion: String by project

dependencies {
    // --- The one generated Java Test_Client (Requirement 1.6) ---------------
    // Consumed from the ../client-java included build; this is the only client
    // the Tests use.
    testImplementation("aws.cryptography.esdk.testserver:esdk-test-server-client-java")

    // --- Shared TestServer test-support -------------------------------------
    // Feature/known-bug gates, endpoint registry, generic TestServerClientCache.
    // The ESDK-local TestServerClients wraps it with the ESDK client type.
    testImplementation("aws.cryptography.testserver:commons-test-server-tests-support")

    // --- Client runtime: rpcv2Cbor protocol + JDK HTTP transport ------------
    // client-java exposes these as `implementation`, so declare them here for
    // compile access to the client builder, protocol, and transport types.
    testImplementation("software.amazon.smithy.java:client-core:$smithyJavaVersion")
    testImplementation("software.amazon.smithy.java:client-rpcv2-cbor:$smithyJavaVersion")
    testImplementation("software.amazon.smithy.java:client-http:$smithyJavaVersion")

    // --- Test frameworks ----------------------------------------------------
    // jqwik: property-based testing (Property 1). JUnit 5: example-based tests.
    testImplementation("net.jqwik:jqwik:$jqwikVersion")
    testImplementation("org.junit.jupiter:junit-jupiter-api:$junitVersion")
    // junit-jupiter-params powers the deterministic per-scenario parameterized
    // blob round-trip Test (Task 14.3): one named execution per keyring/CMM/
    // algorithm-suite scenario.
    testImplementation("org.junit.jupiter:junit-jupiter-params:$junitVersion")
    // Parses the AWS Crypto Tools test-vector-framework manifest + keys.json
    // that TestVectorManifestTests drives through the Test_Client.
    testImplementation("com.fasterxml.jackson.core:jackson-databind:2.17.2")
    testRuntimeOnly("org.junit.jupiter:junit-jupiter-engine:$junitVersion")
}

tasks.withType<Test>().configureEach {
    // Per-test coverage zeroes each server's counters between tests, so the tests must run one at a time.
    if (System.getenv("TESTSERVER_PER_TEST_COVERAGE") != null) {
        systemProperty("junit.jupiter.execution.parallel.enabled", "false")
    }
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
    // The ESDK's tests run thousands of times each, so a run file is kept for every failing run and the
    // first 20 passing runs of each test class on each server.
    systemProperty("testserver.testRuns.keepPassing", "20")
    // StatefulRunLog writes each stateful test run here, for the dashboard's Stateful runs page.
    systemProperty(
        "testserver.statefulRuns",
        layout.buildDirectory.dir("test-results/stateful-runs").get().asFile.path,
    )
    // The vector suites hold ~260k dynamic tests and their messages; the 512 MiB
    // default leaves the test JVM spending most of its time in GC.
    maxHeapSize = "3g"
    useJUnitPlatform {
        // jqwik registers its own JUnit Platform engine; include it explicitly.
        includeEngines("jqwik", "junit-jupiter")
    }
    // Surface which runtime endpoint configuration was used. Both namespaces
    // are passed through: testserver.* is the shared orchestrator-emitted
    // boundary (targets/features/featureCatalog/rawRsaPaddingSchemes/knownBugs/
    // referenceImplementation), and esdk.testserver.* carries the ESDK-only
    // per-SDK properties (the KMS key ARNs KmsRuntimeConfig reads) the shared
    // orchestrator does not touch.
    systemProperties(
        System.getProperties()
            .stringPropertyNames()
            .filter { it.startsWith("testserver.") || it.startsWith("esdk.testserver.") }
            .associateWith { System.getProperty(it) }
    )
    testLogging {
        // Results come from the JUnit XML; logging every passed and skipped test
        // (~300k) costs the Gradle daemon a core.
        events("failed")
        showStandardStreams = true
    }
}

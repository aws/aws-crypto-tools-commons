// The single S3EC TestServer `Tests` suite.
//
// The suite drives every Language_Server through the ONE generated Java
// Test_Client (../client-java), consumed as a Gradle composite ("included")
// build rather than regenerating any client here.
//
// The Tests are endpoint-only: every Language_Server is located exclusively
// through the `testserver.targets` runtime configuration supplied by the
// shared orchestrator. No Language_Server build is included here.

pluginManagement {
    repositories {
        mavenCentral()
        gradlePluginPortal()
    }
}

rootProject.name = "s3ec-test-server-tests"

// The one and only generated Java Test_Client.
includeBuild("../client-java") {
    dependencySubstitution {
        substitute(module("aws.cryptography.s3ec.testserver:s3ec-test-server-client-java"))
            .using(project(":"))
    }
}

// The shared TestServer test-support (FeatureGate, KnownBugGate, TargetPair,
// LanguageServerTarget/Registry, TestServerClientCache, etc.), consumed from
// the top-level test-server-common/ tree. The S3EC-specific client wrapper
// (S3ECTestServerClients) lives in this Tests module.
includeBuild("../../../test-server-common/tests-support") {
    dependencySubstitution {
        substitute(module("aws.cryptography.testserver:commons-test-server-tests-support"))
            .using(project(":"))
    }
}

// Builds the single, typed Java Test_Client for the S3EC TestServer
// service over the restJson1 protocol.

plugins {
    `java-library`
    id("software.amazon.smithy.gradle.smithy-base")
}

repositories {
    mavenCentral()
}

val smithyJavaVersion: String by project
val smithyAwsTraitsVersion: String by project

dependencies {
    // --- Code generation (smithy build classpath only) ---
    smithyBuild("software.amazon.smithy.java:codegen-plugin:$smithyJavaVersion")
    smithyBuild("software.amazon.smithy:smithy-aws-traits:$smithyAwsTraitsVersion")

    // --- Runtime dependencies of the generated client ---
    implementation("software.amazon.smithy.java:client-core:$smithyJavaVersion")
    implementation("software.amazon.smithy.java:aws-client-restjson:$smithyJavaVersion")
}

smithy {
    format.set(false)
}

sourceSets {
    main {
        smithy {
            srcDir("../model")
        }
    }
}

afterEvaluate {
    val clientPath = smithy.getPluginProjectionPath(smithy.sourceProjection.get(), "java-codegen").get()
    sourceSets {
        main {
            java {
                srcDir("$clientPath/java")
            }
            resources {
                srcDir("$clientPath/resources")
            }
        }
    }
}

tasks.named("compileJava") {
    dependsOn("smithyBuild")
}

tasks.named("processResources") {
    dependsOn("smithyBuild")
}

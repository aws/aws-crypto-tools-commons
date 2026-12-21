/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */
package software.amazon.encryption.s3;

import aws.cryptography.testserver.tests.TestServerClientCache;
import java.net.URI;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Supplier;
import software.amazon.encryption.s3.client.S3ECTestServerClient;
import software.amazon.smithy.java.client.http.JavaHttpClientTransport;

/**
 * Shared helpers for the S3EC Tests, the commons counterpart of TestUtils in the
 * S3EC Python repository's test-server/java-tests. It holds only what the Tests
 * ported so far use; each ported Test brings the helpers it needs. Language_Servers
 * come from the orchestrator (LanguageServerRegistry), not a fixed list of ports.
 */
public final class TestUtils {

    /** The KMS key every Language_Server wraps data keys with. */
    public static final String KMS_KEY_ARN = envOrDefault(
        "TEST_SERVER_KMS_KEY_ARN",
        "arn:aws:kms:us-west-2:370957321024:alias/S3EC-Test-Server-Github-KMS-Key");

    /** The S3 bucket the Language_Servers write test objects to. */
    public static final String BUCKET = envOrDefault(
        "TEST_SERVER_S3_BUCKET",
        "s3ec-test-server-github-bucket");

    private static final DateTimeFormatter SUFFIX_FORMAT =
        DateTimeFormatter.ofPattern("-yyMMdd-hhmmss-");

    // One generated Java Test_Client per Language_Server endpoint, using the
    // restJson1 protocol from the S3EC Smithy model over the JDK HTTP transport.
    private static final TestServerClientCache<S3ECTestServerClient> CLIENTS =
        new TestServerClientCache<>(TestUtils::buildClient);

    private TestUtils() {
    }

    /** @return a shared, reused S3EC Test_Client for the Language_Server at {@code endpoint}. */
    public static S3ECTestServerClient testServerClientFor(URI endpoint) {
        return CLIENTS.forEndpoint(endpoint);
    }

    /** Run a single Test_Client call, retrying only a transport-level failure. */
    public static <T> T withRetry(Supplier<T> call) {
        return TestServerClientCache.withRetry(call);
    }

    /** @return {@code s} followed by a timestamp and a random number, so each run writes new object keys. */
    public static String appendTestSuffix(String s) {
        return s + LocalDateTime.now().format(SUFFIX_FORMAT) + ThreadLocalRandom.current().nextInt(100000);
    }

    private static S3ECTestServerClient buildClient(URI endpoint) {
        return S3ECTestServerClient.builder()
            .endpoint(endpoint.toString())
            .transport(new JavaHttpClientTransport())
            .build();
    }

    private static String envOrDefault(String name, String defaultValue) {
        String value = System.getenv(name);
        return value != null ? value : defaultValue;
    }
}

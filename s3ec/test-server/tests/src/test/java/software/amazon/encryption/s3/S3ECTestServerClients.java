/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */
package software.amazon.encryption.s3;

import aws.cryptography.testserver.tests.TestServerClientCache;
import java.net.URI;
import java.util.function.Supplier;
import software.amazon.encryption.s3.client.S3ECTestServerClient;
import software.amazon.smithy.java.client.http.JavaHttpClientTransport;

/**
 * The S3EC-side thin wrapper over the shared {@link TestServerClientCache}:
 * caches ONE generated Java Test_Client per Language_Server endpoint, built with
 * the restJson1 protocol declared at the service level in the S3EC Smithy model,
 * over the JDK HTTP transport.
 */
public final class S3ECTestServerClients {

    private static final TestServerClientCache<S3ECTestServerClient> CACHE =
        new TestServerClientCache<>(S3ECTestServerClients::build);

    private S3ECTestServerClients() {
    }

    /** @return a shared, reused S3EC Test_Client targeting {@code endpoint}. */
    public static S3ECTestServerClient forEndpoint(URI endpoint) {
        return CACHE.forEndpoint(endpoint);
    }

    /** Run a single Test_Client call, retrying only a transport-level failure. */
    public static <T> T withRetry(Supplier<T> call) {
        return TestServerClientCache.withRetry(call);
    }

    private static S3ECTestServerClient build(URI endpoint) {
        return S3ECTestServerClient.builder()
            .endpoint(endpoint.toString())
            .transport(new JavaHttpClientTransport())
            .build();
    }
}

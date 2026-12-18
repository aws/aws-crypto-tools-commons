/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */
package software.amazon.encryption.s3;

import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.concurrent.ThreadLocalRandom;

/** The AWS resources the S3EC Tests use, and helpers for naming test objects. */
public final class TestResources {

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

    private TestResources() {
    }

    /** @return {@code s} followed by a timestamp and a random number, so each run writes new object keys. */
    public static String appendTestSuffix(String s) {
        return s + LocalDateTime.now().format(SUFFIX_FORMAT) + ThreadLocalRandom.current().nextInt(100000);
    }

    private static String envOrDefault(String name, String defaultValue) {
        String value = System.getenv(name);
        return value != null ? value : defaultValue;
    }
}

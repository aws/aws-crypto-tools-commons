/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

package software.amazon.encryption.s3;

import static org.junit.jupiter.api.Assertions.assertThrows;

import aws.cryptography.testserver.tests.KnownBugGate;
import org.junit.jupiter.api.function.Executable;
import software.amazon.encryption.s3.TestUtils.LanguageServerTarget;
import software.amazon.encryption.s3.model.S3ECTestServerException;

/**
 * The result of a check that a call to one language's server fails.
 *
 * <p>The call runs right away, and the check keeps its AssertionError instead of throwing it.
 * The test then names the known bug that breaks the check:
 * <pre>{@code
 * client.getFails(objectKey)
 *     .unlessKnownBug("some-bug-id");
 * }</pre>
 */
final class FailureCheck {

    private final LanguageServerTarget language;
    /** Why the check failed, or null when it passed. */
    private final AssertionError failure;

    private FailureCheck(LanguageServerTarget language, AssertionError failure) {
        this.language = language;
        this.failure = failure;
    }

    /** Run {@code call} on {@code language}'s server, and check that the server rejects it. */
    static FailureCheck run(LanguageServerTarget language, Executable call, String what) {
        try {
            assertThrows(S3ECTestServerException.class, call, what);
            return new FailureCheck(language, null);
        } catch (AssertionError failed) {
            return new FailureCheck(language, failed);
        }
    }

    /**
     * For a language whose bug-config.json lists {@code bugId}, a failed check skips the test.
     * A passed check then fails the test, because the bug-config.json entry is out of date.
     * For other languages, a failed check fails the test.
     */
    void unlessKnownBug(String bugId) {
        KnownBugGate.gateDeclaredOutcome(bugId, TestUtils.registryTarget(language), failure);
    }
}

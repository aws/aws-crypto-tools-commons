/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

package software.amazon.encryption.s3;

import static org.junit.jupiter.api.Assertions.assertThrows;

import aws.cryptography.testserver.tests.KnownBugGate;
import software.amazon.encryption.s3.TestUtils.LanguageServerTarget;
import software.amazon.encryption.s3.model.S3ECTestServerException;

/**
 * The result of a check of a call to one language's server, for a check that some language's known bug breaks.
 *
 * <p>The call runs right away, and the check keeps its AssertionError instead of throwing it.
 * The test then names the known bug that breaks the check:
 * <pre>{@code
 * client.checkGetFails(objectKey)
 *     .unlessKnownBug("some-bug-id");
 * }</pre>
 * A check that the test does not end with {@link #unlessKnownBug} never fails the test,
 * so a check that no known bug breaks uses the client's plain methods, such as {@code getFails}.
 */
final class ServerCheck {

    private final LanguageServerTarget language;
    /** Why the check failed, or null when it passed. */
    private final AssertionError failure;

    private ServerCheck(LanguageServerTarget language, AssertionError failure) {
        this.language = language;
        this.failure = failure;
    }

    /** Run {@code call} on {@code language}'s server, and check that the server rejects it. */
    static ServerCheck fails(LanguageServerTarget language, Runnable call, String what) {
        try {
            assertThrows(S3ECTestServerException.class, call::run, what);
            return new ServerCheck(language, null);
        } catch (AssertionError failed) {
            return new ServerCheck(language, failed);
        }
    }

    /** Run {@code call} on {@code language}'s server, and check that the server takes it and its assertions pass. */
    static ServerCheck succeeds(LanguageServerTarget language, Runnable call, String what) {
        try {
            call.run();
            return new ServerCheck(language, null);
        } catch (AssertionError failed) {
            return new ServerCheck(language, failed);
        } catch (S3ECTestServerException rejected) {
            return new ServerCheck(language, new AssertionError(what + " failed", rejected));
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

    /** Fail the test if the check failed: for an input that no known bug breaks. */
    void orFail() {
        if (failure != null) {
            throw failure;
        }
    }
}

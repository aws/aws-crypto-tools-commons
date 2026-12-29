/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

package software.amazon.encryption.s3;

import java.lang.reflect.Method;

import org.junit.jupiter.api.extension.ExtensionContext;
import org.junit.jupiter.api.extension.InvocationInterceptor;
import org.junit.jupiter.api.extension.ReflectiveInvocationContext;
import org.opentest4j.TestAbortedException;

/**
 * Skips a test case before it runs when none of its servers is in the run's
 * focus (see TestUtils). JUnit registers it for every test through
 * META-INF/services, with extension autodetection on in build.gradle.kts.
 */
public final class FocusExtension implements InvocationInterceptor {
    @Override
    public void interceptTestTemplateMethod(
        Invocation<Void> invocation,
        ReflectiveInvocationContext<Method> invocationContext,
        ExtensionContext extensionContext
    ) throws Throwable {
        String reason = TestUtils.outsideFocus(invocationContext.getArguments());
        if (reason != null) {
            invocation.skip();
            throw new TestAbortedException(reason);
        }
        invocation.proceed();
    }
}

package aws.cryptography.testserver.tests;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.util.List;
import org.junit.jupiter.api.Test;

class S3AesKeyringInputsTest {

    @Test
    void defaultRunHasOnlyTheFixedExamples() {
        assertEquals(List.of("128-bit wrapping key", "192-bit wrapping key", "256-bit wrapping key"),
            S3AesKeyringInputs.validWrappingKeys(Fuzz.NONE).stream().map(Example::name).toList());
        assertEquals(11, S3AesKeyringInputs.invalidWrappingKeys(Fuzz.NONE).size());
        assertEquals(4, S3AesKeyringInputs.unknownKeyProviderInfos(Fuzz.NONE).size());
    }

    @Test
    void everyInputFollowsTheRuleItsListClaims() {
        Fuzz fuzz = new Fuzz(500, 42, null);
        for (Example<byte[]> valid : S3AesKeyringInputs.validWrappingKeys(fuzz)) {
            assertTrue(isValidLength(valid.value()), valid.name());
        }
        for (Example<byte[]> invalid : S3AesKeyringInputs.invalidWrappingKeys(fuzz)) {
            assertFalse(isValidLength(invalid.value()), invalid.name());
            assertTrue(invalid.value().length >= 1 && invalid.value().length <= 128, invalid.name());
        }
        for (Example<String> unknown : S3AesKeyringInputs.unknownKeyProviderInfos(fuzz)) {
            assertFalse(List.of("AES/GCM", "AESWrap", "AES").contains(unknown.value()), unknown.name());
            assertFalse(unknown.value().isEmpty(), unknown.name());
        }
    }

    /** The rule in s3-aes-keyring.md, written out again here so the lists are checked against it. */
    private static boolean isValidLength(byte[] key) {
        return key.length == 16 || key.length == 24 || key.length == 32;
    }
}

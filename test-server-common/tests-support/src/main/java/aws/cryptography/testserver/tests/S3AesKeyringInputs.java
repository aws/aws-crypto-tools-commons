package aws.cryptography.testserver.tests;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Inputs for the S3 Encryption Client's AES keyring.
 *
 * <p>s3-aes-keyring.md in the specification says the wrapping key must hold 128, 192 or 256 bits,
 * and that the Key Provider Info of an encrypted data key must be "AES/GCM", "AESWrap" or "AES".
 *
 * <p>A normal run tests only the fixed examples. {@link Fuzz} says how to add random ones.
 */
public final class S3AesKeyringInputs {

    private static final int[] WRAPPING_KEY_LENGTHS = {16, 24, 32};
    private static final int MAX_INVALID_KEY_LENGTH = 128;
    /** The Key Provider Info values that the AES keyring decrypts. */
    public static final Set<String> KNOWN_KEY_PROVIDER_INFOS = Set.of("AES/GCM", "AESWrap", "AES");
    private static final String KEY_PROVIDER_INFO_CHARACTERS =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789/-+";
    private static final int MAX_KEY_PROVIDER_INFO_LENGTH = 20;

    private S3AesKeyringInputs() {
    }

    /** One wrapping key of each length that the AES keyring takes. */
    public static List<Example<byte[]>> validWrappingKeys() {
        return validWrappingKeys(Fuzz.configured());
    }

    static List<Example<byte[]>> validWrappingKeys(Fuzz fuzz) {
        List<Example<byte[]>> examples = new ArrayList<>();
        for (int length : WRAPPING_KEY_LENGTHS) {
            examples.add(wrappingKey(countingBytes(length)));
        }
        examples.addAll(fuzz.examples("validWrappingKeys", random -> {
            byte[] key = new byte[WRAPPING_KEY_LENGTHS[random.nextInt(WRAPPING_KEY_LENGTHS.length)]];
            random.nextBytes(key);
            return wrappingKey(key);
        }));
        return examples;
    }

    /**
     * Wrapping keys whose length is not 128, 192 or 256 bits.
     * None is empty: a server may treat an empty key as no key, and fail for that reason instead.
     */
    public static List<Example<byte[]>> invalidWrappingKeys() {
        return invalidWrappingKeys(Fuzz.configured());
    }

    static List<Example<byte[]>> invalidWrappingKeys(Fuzz fuzz) {
        List<Example<byte[]>> examples = new ArrayList<>();
        for (int length : new int[] {1, 8, 15, 17, 20, 23, 25, 31, 33, 48, 64}) {
            examples.add(wrappingKey(countingBytes(length)));
        }
        examples.addAll(fuzz.examples("invalidWrappingKeys", random -> {
            int length;
            do {
                length = 1 + random.nextInt(MAX_INVALID_KEY_LENGTH);
            } while (length == 16 || length == 24 || length == 32);
            byte[] key = new byte[length];
            random.nextBytes(key);
            return wrappingKey(key);
        }));
        return examples;
    }

    /** Key Provider Info values that name no wrapping algorithm of the AES keyring. */
    public static List<Example<String>> unknownKeyProviderInfos() {
        return unknownKeyProviderInfos(Fuzz.configured());
    }

    static List<Example<String>> unknownKeyProviderInfos(Fuzz fuzz) {
        List<Example<String>> examples = new ArrayList<>();
        examples.add(new Example<>("the AES/GCM cipher name", "AES/GCM/NoPadding"));
        examples.add(new Example<>("AES/GCM in lower case", "aes/gcm"));
        examples.add(new Example<>("AES/CBC", "AES/CBC"));
        examples.add(new Example<>("AESWrapPad", "AESWrapPad"));
        examples.addAll(fuzz.examples("unknownKeyProviderInfos", random -> {
            String info;
            do {
                StringBuilder chars = new StringBuilder();
                int length = 1 + random.nextInt(MAX_KEY_PROVIDER_INFO_LENGTH);
                for (int i = 0; i < length; i++) {
                    chars.append(KEY_PROVIDER_INFO_CHARACTERS.charAt(random.nextInt(KEY_PROVIDER_INFO_CHARACTERS.length())));
                }
                info = chars.toString();
            } while (KNOWN_KEY_PROVIDER_INFOS.contains(info));
            return new Example<>(info, info);
        }));
        return examples;
    }

    private static Example<byte[]> wrappingKey(byte[] key) {
        return new Example<>(key.length * 8 + "-bit wrapping key", key);
    }

    /** The bytes 0, 1, 2 and so on: a fixed key that is easy to spot in a log. */
    private static byte[] countingBytes(int length) {
        byte[] key = new byte[length];
        for (int i = 0; i < length; i++) {
            key[i] = (byte) i;
        }
        return key;
    }
}

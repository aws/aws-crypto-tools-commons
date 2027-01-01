/*
 * Copyright Amazon.com, Inc. or its affiliates. All Rights Reserved.
 * SPDX-License-Identifier: Apache-2.0
 */

package software.amazon.encryption.s3;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static software.amazon.encryption.s3.TestUtils.BUCKET;
import static software.amazon.encryption.s3.TestUtils.CPP_V2_TRANSITION;
import static software.amazon.encryption.s3.TestUtils.CPP_V3;
import static software.amazon.encryption.s3.TestUtils.ENCRYPTION_CONTEXT_ON_ENCRYPT_UNSUPPORTED;
import static software.amazon.encryption.s3.TestUtils.IMPROVED_VERSIONS;
import static software.amazon.encryption.s3.TestUtils.LANGUAGES_WITH_SECURITY_PROFILE;
import static software.amazon.encryption.s3.TestUtils.NET_V3_TRANSITION;
import static software.amazon.encryption.s3.TestUtils.NET_V4;
import static software.amazon.encryption.s3.TestUtils.PYTHON_V4;
import static software.amazon.encryption.s3.TestUtils.RANGED_GETS_SUPPORTED;
import static software.amazon.encryption.s3.TestUtils.orSkip;
import static software.amazon.encryption.s3.TestUtils.RUBY_V2_TRANSITION;
import static software.amazon.encryption.s3.TestUtils.RUBY_V3;
import static software.amazon.encryption.s3.TestUtils.appendTestSuffix;
import static software.amazon.encryption.s3.TestUtils.clientsRawAesForTest;
import static software.amazon.encryption.s3.TestUtils.validateServersRunning;
import static software.amazon.encryption.s3.model.EncryptionAlgorithm.ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY;
import static software.amazon.encryption.s3.model.EncryptionAlgorithm.ALG_AES_256_GCM_IV12_TAG16_NO_KDF;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.stream.Stream;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import aws.cryptography.testserver.tests.Example;
import aws.cryptography.testserver.tests.S3AesKeyringInputs;
import com.amazonaws.services.s3.AmazonS3;
import com.amazonaws.services.s3.AmazonS3ClientBuilder;
import com.amazonaws.services.s3.AmazonS3Encryption;
import com.amazonaws.services.s3.AmazonS3EncryptionClient;
import com.amazonaws.services.s3.model.CryptoConfiguration;
import com.amazonaws.services.s3.model.CryptoMode;
import com.amazonaws.services.s3.model.CryptoStorageMode;
import com.amazonaws.services.s3.model.EncryptionMaterials;
import com.amazonaws.services.s3.model.ObjectMetadata;
import com.amazonaws.services.s3.model.S3Object;
import com.amazonaws.services.s3.model.StaticEncryptionMaterialsProvider;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import software.amazon.encryption.s3.TestUtils.LanguageServerTarget;
import software.amazon.encryption.s3.model.EncryptionAlgorithm;
import software.amazon.encryption.s3.model.S3ECTestServerException;

/**
 * The AES keyring, s3-aes-keyring.md in the specification, on every server that supports raw AES.
 *
 * <p>Each server writes and reads its own objects.
 * The checks of the stored encrypted data key read the object straight from S3,
 * and decrypt the key here with the JDK's AES-GCM.
 */
public class AesKeyringTest {

    private static final String BODY = "aes-keyring-test-body";
    private static final int IV_LENGTH = 12;
    private static final int TAG_LENGTH = 16;
    private static final int DATA_KEY_LENGTH = 32;
    private static final Map<String, String> MATERIALS_DESCRIPTION = Map.of("purpose", "aes-keyring-test");
    private static final Map<String, String> OTHER_MATERIALS_DESCRIPTION = Map.of("purpose", "another-aes-key");
    private static final Map<String, String> ENCRYPTION_CONTEXT = Map.of("ec-key", "ec-value");
    /** ENCRYPTION_CONTEXT as the JSON a keyring would add to the AES-GCM AAD if it used it. */
    private static final String ENCRYPTION_CONTEXT_JSON = "{\"ec-key\":\"ec-value\"}";

    /** Ruby, C++ and Python throw on a non-empty encryption context with an AES keyring, as the spec says they SHOULD. */
    private static final Set<String> REJECTS_ENCRYPTION_CONTEXT_ON_ENCRYPT =
        Set.of(RUBY_V2_TRANSITION, RUBY_V3, CPP_V2_TRANSITION, CPP_V3, PYTHON_V4);
    /** Python, a new implementation, throws on a mismatched Materials Description, as the spec says it SHOULD. */
    private static final Set<String> REJECTS_MISMATCHED_MATERIALS_DESCRIPTION = Set.of(PYTHON_V4);
    /**
     * The spec makes an AES Materials Description a MAY.
     * The .NET S3EC has no option for one. The C++ S3EC takes it only as a per-call map,
     * which it rejects with AES/GCM.
     */
    private static final Set<String> NO_MATERIALS_DESCRIPTION = Set.of(NET_V3_TRANSITION, NET_V4, CPP_V2_TRANSITION, CPP_V3);
    /** The Ruby and C++ S3EC have no option for additional AES decryption key material, which the spec makes a MAY. */
    private static final Set<String> NO_ADDITIONAL_DECRYPTION_KEY_MATERIAL =
        Set.of(RUBY_V2_TRANSITION, RUBY_V3, CPP_V2_TRANSITION, CPP_V3);
    /** Java takes an additional decryption key of any length. */
    private static final String ADDITIONAL_KEY_LENGTH_UNCHECKED = "s3ec-aes-additional-key-length-unchecked";
    /** C++ fails to encrypt with a 128-bit or 192-bit wrapping key. */
    private static final String SHORT_WRAPPING_KEYS_REJECTED = "s3ec-aes-keyring-rejects-128-and-192-bit-keys";
    /** .NET and Ruby can't decrypt a data key wrapped with AESWrap. */
    private static final String AESWRAP_DECRYPT_UNSUPPORTED = "s3ec-aes-keyring-aeswrap-decrypt-unsupported";
    /** C++ can't decrypt an object whose data key is encrypted with AES in ECB mode. */
    private static final String AES_DECRYPT_UNSUPPORTED = "s3ec-aes-keyring-aes-decrypt-unsupported";
    /** C++ decrypts an encrypted data key whose AES-GCM authentication tag does not verify. */
    private static final String KEY_UNWRAP_TAG_UNCHECKED = "s3ec-aes-keyring-gcm-tag-unchecked";
    private static final int AES_256_KEY_LENGTH = 32;
    /** The first RANGE_LENGTH bytes of an object. */
    private static final String RANGE = "bytes=0-4";
    private static final int RANGE_LENGTH = 5;

    private static final SecureRandom RANDOM = new SecureRandom();
    private static final AmazonS3 S3 = AmazonS3ClientBuilder.defaultClient();
    private static final ObjectMapper JSON = new ObjectMapper();

    /** The wrapping key that the SDK for Java v1 used to write the legacy objects. */
    private static byte[] legacyWrappingKey;
    /** Written by the SDK for Java v1 in AuthenticatedEncryption mode: its data key is wrapped with AESWrap. */
    private static String aesWrapObject;
    /** Written by the SDK for Java v1 in EncryptionOnly mode: its data key is encrypted with AES in ECB mode. */
    private static String aesObject;

    @BeforeAll
    static void writeLegacyObjects() throws GeneralSecurityException {
        validateServersRunning();
        KeyGenerator keyGenerator = KeyGenerator.getInstance("AES");
        keyGenerator.init(256);
        SecretKey key = keyGenerator.generateKey();
        legacyWrappingKey = key.getEncoded();

        aesWrapObject = appendTestSuffix("aes-keyring-v1-aeswrap");
        v1Client(key, CryptoMode.AuthenticatedEncryption).putObject(BUCKET, aesWrapObject, BODY);
        aesObject = appendTestSuffix("aes-keyring-v1-aes");
        v1Client(key, CryptoMode.EncryptionOnly).putObject(BUCKET, aesObject, BODY);
    }

    private static AmazonS3Encryption v1Client(SecretKey key, CryptoMode mode) {
        return AmazonS3EncryptionClient.encryptionBuilder()
            .withCryptoConfiguration(new CryptoConfiguration(mode).withStorageMode(CryptoStorageMode.ObjectMetadata))
            .withEncryptionMaterials(new StaticEncryptionMaterialsProvider(new EncryptionMaterials(key)))
            .build();
    }

    static Stream<Arguments> servers() {
        return clientsRawAesForTest();
    }

    /** Each server with the non-committing suite, and the improved servers also with the committing suite. */
    static Stream<Arguments> serversAndSuites() {
        return clientsRawAesForTest().flatMap(server -> {
            Object target = server.get()[0];
            Stream<Arguments> nonCommitting = Stream.of(Arguments.of(target, ALG_AES_256_GCM_IV12_TAG16_NO_KDF));
            return IMPROVED_VERSIONS.contains(((LanguageServerTarget) target).getLanguageName())
                ? Stream.concat(nonCommitting, Stream.of(Arguments.of(target, ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY)))
                : nonCommitting;
        });
    }

    static Stream<Arguments> serversAndValidWrappingKeys() {
        return clientsRawAesForTest().flatMap(server -> S3AesKeyringInputs.validWrappingKeys().stream()
            .map(key -> Arguments.of(server.get()[0], key)));
    }

    static Stream<Arguments> serversAndInvalidWrappingKeys() {
        return clientsRawAesForTest().flatMap(server -> S3AesKeyringInputs.invalidWrappingKeys().stream()
            .map(key -> Arguments.of(server.get()[0], key)));
    }

    static Stream<Arguments> serversAndUnknownKeyProviderInfos() {
        return clientsRawAesForTest().flatMap(server -> S3AesKeyringInputs.unknownKeyProviderInfos().stream()
            .map(info -> Arguments.of(server.get()[0], info)));
    }

    static Stream<Arguments> serversWithMaterialsDescription() {
        return clientsRawAesForTest().filter(server ->
            !NO_MATERIALS_DESCRIPTION.contains(((LanguageServerTarget) server.get()[0]).getLanguageName()));
    }

    /** The servers with a Materials Description and additional AES decryption key material. */
    static Stream<Arguments> serversWithAdditionalDecryptionKeyMaterial() {
        return serversWithMaterialsDescription().filter(server ->
            !NO_ADDITIONAL_DECRYPTION_KEY_MATERIAL.contains(((LanguageServerTarget) server.get()[0]).getLanguageName()));
    }

    static Stream<Arguments> serversWithAdditionalDecryptionKeyMaterialAndInvalidWrappingKeys() {
        return serversWithAdditionalDecryptionKeyMaterial().flatMap(server -> S3AesKeyringInputs.invalidWrappingKeys().stream()
            .map(key -> Arguments.of(server.get()[0], key)));
    }

    /** The servers that take an encryption context on PutObject: .NET takes none on encrypt. */
    static Stream<Arguments> serversThatTakeAnEncryptionContextOnEncrypt() {
        return clientsRawAesForTest().filter(server ->
            !ENCRYPTION_CONTEXT_ON_ENCRYPT_UNSUPPORTED.contains(((LanguageServerTarget) server.get()[0]).getLanguageName()));
    }

    /**
     * The servers that encrypt an object whose PutObject call has an encryption context.
     * Ruby, C++ and Python reject an encryption context with an AES keyring, which the spec allows: OnEncrypt SHOULD throw.
     */
    static Stream<Arguments> serversWithEncryptionContextOnEncrypt() {
        return orSkip(serversThatTakeAnEncryptionContextOnEncrypt().filter(server ->
            !REJECTS_ENCRYPTION_CONTEXT_ON_ENCRYPT.contains(((LanguageServerTarget) server.get()[0]).getLanguageName())),
            "encrypts with an encryption context and an AES keyring");
    }

    /** The servers that encrypt with the committing suite and support ranged gets. */
    static Stream<Arguments> serversWithRangedGets() {
        return orSkip(clientsRawAesForTest().filter(server -> {
            String name = ((LanguageServerTarget) server.get()[0]).getLanguageName();
            return IMPROVED_VERSIONS.contains(name) && RANGED_GETS_SUPPORTED.contains(name);
        }), "encrypts with the committing suite and supports ranged gets");
    }

    @ParameterizedTest(name = "{displayName} {1} for {0}")
    @MethodSource("serversAndValidWrappingKeys")
    void wrappingKeyMustHave128192Or256Bits(LanguageServerTarget language, Example<byte[]> wrappingKey) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=test
        //# The wrapping key MUST contain 128, 192, or 256 bits of key material.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=exception
        //= reason=Every server builds the wrapping key from the aesKey bytes, so no test can leave the key out.
        //# On initialization, the caller MUST provide an AES wrapping key.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=exception
        //= reason=Every server builds the wrapping key from the aesKey bytes, so no test can pass a null key.
        //# If the caller provides a null wrapping key, the AesKeyring MUST throw an exception.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=exception
        //= reason=Every server makes the aesKey bytes an AES key, so no test can pass a key of another type.
        //# If the implementing language provides an AES-specific key type or algorithm identifier, the AesKeyring MUST reject a wrapping key that does not use that type or identifier.
        String objectKey = appendTestSuffix("aes-keyring-key-length-" + language);

        // wrapping key contains 128, 192, or 256 bits of key material: succeeds
        ServerCheck roundTrip = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey.value())
            .checkRoundTrips(objectKey, BODY);
        if (wrappingKey.value().length < AES_256_KEY_LENGTH) {
            roundTrip.unlessKnownBug(SHORT_WRAPPING_KEYS_REJECTED);
        } else {
            roundTrip.orFail();
        }
    }

    @ParameterizedTest(name = "{displayName} {1} for {0}")
    @MethodSource("serversAndInvalidWrappingKeys")
    void wrappingKeyOfAnyOtherLengthMustFail(LanguageServerTarget language, Example<byte[]> wrappingKey) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=test
        //# The wrapping key MUST contain 128, 192, or 256 bits of key material.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=test
        //# If the wrapping key has any other length, the AesKeyring MUST throw an exception.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# If AES-GCM encryption does not succeed, OnEncrypt MUST throw an exception.
        String objectKey = appendTestSuffix("aes-keyring-bad-key-length-" + language);

        // wrapping key has any other length: fails, when the client is created or when it first encrypts.
        // Java takes the key and its AES-GCM encryption then does not succeed.
        // The Java server reports a failed PutObject as a GenericServerError, so any error counts.
        assertThrows(S3ECTestServerException.class, () -> AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey.value())
            .create()
            .put(objectKey, BODY));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("serversWithMaterialsDescription")
    void materialsDescriptionMayBeProvided(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=test
        //# On initialization, the caller MAY provide a Materials Description, a map of string keys to string values which describes the wrapping key.
        byte[] wrappingKey = randomWrappingKey();
        String withDescription = appendTestSuffix("aes-keyring-matdesc-" + language);
        String withoutDescription = appendTestSuffix("aes-keyring-no-matdesc-" + language);

        // Materials Description provided: succeeds
        AesKeyringClient described = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .materialsDescription(MATERIALS_DESCRIPTION)
            .create();
        described.put(withDescription, BODY);
        assertEquals(BODY, described.get(withDescription));

        // Materials Description not provided: succeeds
        AesKeyringClient undescribed = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create();
        undescribed.put(withoutDescription, BODY);
        assertEquals(BODY, undescribed.get(withoutDescription));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("serversWithMaterialsDescription")
    void onEncryptMustSetTheMaterialsDescription(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# If a non-empty Materials Description was provided on initialization, OnEncrypt MUST set it on the [encryption materials](../structures.md#encryption-materials).
        byte[] wrappingKey = randomWrappingKey();
        String withDescription = appendTestSuffix("aes-keyring-matdesc-stored-" + language);
        String withoutDescription = appendTestSuffix("aes-keyring-no-matdesc-stored-" + language);

        // non-empty Materials Description was provided on initialization: the object's x-amz-matdesc holds it
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .materialsDescription(MATERIALS_DESCRIPTION)
            .create()
            .put(withDescription, BODY);
        assertEquals(MATERIALS_DESCRIPTION, storedMaterialsDescription(withDescription));

        // no Materials Description was provided on initialization: the object's x-amz-matdesc is empty
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create()
            .put(withoutDescription, BODY);
        assertEquals(Map.of(), storedMaterialsDescription(withoutDescription));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void aesWrapMustDecryptOnlyWithLegacyWrappingAlgorithmsEnabled(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=test
        //# On initialization, the caller MAY provide the option to enable legacy wrapping algorithms.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=test
        //# If the caller does not provide the option to enable legacy wrapping algorithms, legacy wrapping algorithms MUST be disabled.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#supported-wrapping-algorithms
        //= type=test
        //# The AesKeyring MUST support decryption using AESWrap.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#ondecrypt
        //= type=test
        //# If decryption using AESWrap is attempted while legacy wrapping algorithms are not enabled, OnDecrypt MUST throw an exception.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#aeswrap
        //= type=test
        //# When AESWrap is selected, OnDecrypt MUST unwrap the [encrypted data key ciphertext](../structures.md#ciphertext) using the AES Key Wrap algorithm defined in [RFC 3394](https://www.rfc-editor.org/rfc/rfc3394) with the selected decryption key.

        // AESWrap with legacy wrapping algorithms enabled: succeeds
        AesKeyringClient.builder(language)
            .wrappingKey(legacyWrappingKey)
            .legacyWrappingAlgorithms(true)
            .legacyUnauthenticatedModes(true)
            .create()
            .checkGets(aesWrapObject, BODY)
            .unlessKnownBug(AESWRAP_DECRYPT_UNSUPPORTED);

        // AESWrap with the option to enable legacy wrapping algorithms not provided: fails
        AesKeyringClient.builder(language)
            .wrappingKey(legacyWrappingKey)
            .create()
            .getFails(aesWrapObject);
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void aesMustDecryptOnlyWithLegacyWrappingAlgorithmsEnabled(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#supported-wrapping-algorithms
        //= type=test
        //# The AesKeyring MUST support decryption using AES.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#ondecrypt
        //= type=test
        //# If decryption using AES is attempted while legacy wrapping algorithms are not enabled, OnDecrypt MUST throw an exception.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#aes
        //= type=test
        //# When AES is selected, OnDecrypt MUST decrypt the [encrypted data key ciphertext](../structures.md#ciphertext) using AES in ECB mode with the selected decryption key and remove PKCS #7 padding with a 16-byte block size.

        // The object's content is AES-CBC, so the failing client still enables legacy unauthenticated modes
        // and turns off only legacy wrapping algorithms. A server with one SecurityProfile switch can't do that,
        // so there both are off.
        boolean oneSwitch = LANGUAGES_WITH_SECURITY_PROFILE.contains(language.getLanguageName());

        // AES with legacy wrapping algorithms enabled: succeeds
        AesKeyringClient.builder(language)
            .wrappingKey(legacyWrappingKey)
            .legacyWrappingAlgorithms(true)
            .legacyUnauthenticatedModes(true)
            .create()
            .checkGets(aesObject, BODY)
            .unlessKnownBug(AES_DECRYPT_UNSUPPORTED);

        // AES with legacy wrapping algorithms not enabled: fails
        AesKeyringClient.builder(language)
            .wrappingKey(legacyWrappingKey)
            .legacyUnauthenticatedModes(!oneSwitch)
            .create()
            .getFails(aesObject);
    }

    @ParameterizedTest(name = "{displayName} {1} for {0}")
    @MethodSource("serversAndSuites")
    void mustEncryptWithAesGcm(LanguageServerTarget language, EncryptionAlgorithm suite) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#supported-wrapping-algorithms
        //= type=test
        //# The AesKeyring MUST encrypt with AES/GCM.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# - The Key Provider Info MUST be "AES/GCM".

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=exception
        //= reason=An S3EC object stores the Key Provider Info but no Key Provider ID, so no test can read it.
        //# - The Key Provider ID MUST be "S3Keyring".
        byte[] wrappingKey = randomWrappingKey();
        String legacyDisabled = appendTestSuffix("aes-keyring-wrap-alg-" + language);
        String legacyEnabled = appendTestSuffix("aes-keyring-wrap-alg-legacy-" + language);

        // Key Provider Info with legacy wrapping algorithms not enabled: "AES/GCM"
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .encryptionAlgorithm(suite)
            .create()
            .put(legacyDisabled, BODY);
        assertEquals("AES/GCM", storedKeyProviderInfo(legacyDisabled, suite));

        // Key Provider Info with legacy wrapping algorithms enabled: "AES/GCM", not "AESWrap" or "AES"
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .encryptionAlgorithm(suite)
            .legacyWrappingAlgorithms(true)
            .legacyUnauthenticatedModes(true)
            .create()
            .put(legacyEnabled, BODY);
        assertEquals("AES/GCM", storedKeyProviderInfo(legacyEnabled, suite));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void mustNotEncryptWithAesWrap(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#supported-wrapping-algorithms
        //= type=test
        //# The AesKeyring MUST NOT encrypt with AESWrap.
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-no-aeswrap-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .legacyWrappingAlgorithms(true)
            .legacyUnauthenticatedModes(true)
            .create()
            .put(objectKey, BODY);

        // object encrypted with legacy wrapping algorithms enabled, read with them not enabled: succeeds
        AesKeyringClient legacyDisabled = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create();
        assertEquals(BODY, legacyDisabled.get(objectKey));

        // object encrypted with AESWrap, read with legacy wrapping algorithms not enabled: fails
        AesKeyringClient.builder(language)
            .wrappingKey(legacyWrappingKey)
            .create()
            .getFails(aesWrapObject);
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void mustNotEncryptWithAes(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#supported-wrapping-algorithms
        //= type=test
        //# The AesKeyring MUST NOT encrypt with AES.
        // The AES object's content is AES-CBC, so the reading clients enable legacy unauthenticated modes,
        // except on a server with one SecurityProfile switch for both.
        boolean oneSwitch = LANGUAGES_WITH_SECURITY_PROFILE.contains(language.getLanguageName());
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-no-aes-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .legacyWrappingAlgorithms(true)
            .legacyUnauthenticatedModes(true)
            .create()
            .put(objectKey, BODY);

        // object encrypted with legacy wrapping algorithms enabled, read with them not enabled: succeeds
        AesKeyringClient legacyDisabled = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .legacyUnauthenticatedModes(!oneSwitch)
            .create();
        assertEquals(BODY, legacyDisabled.get(objectKey));

        // object encrypted with AES, read with legacy wrapping algorithms not enabled: fails
        AesKeyringClient.builder(language)
            .wrappingKey(legacyWrappingKey)
            .legacyUnauthenticatedModes(!oneSwitch)
            .create()
            .getFails(aesObject);
    }

    @ParameterizedTest(name = "{displayName} {1} for {0}")
    @MethodSource("serversAndSuites")
    void mustDecryptWithAesGcm(LanguageServerTarget language, EncryptionAlgorithm suite) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#supported-wrapping-algorithms
        //= type=test
        //# The AesKeyring MUST support decryption using AES/GCM.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#interface
        //= type=test
        //# The AesKeyring MUST implement the [Keyring interface](keyrings.md#interface) and include the behavior described in the [S3 Keyring](s3-keyring.md).

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# The AesKeyring MUST implement the OnEncrypt operation.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# OnEncrypt MUST return the output EncryptionMaterials containing the plaintext data key and encrypted data key.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#ondecrypt
        //= type=test
        //# The AesKeyring MUST implement the OnDecrypt operation.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#ondecrypt
        //= type=test
        //# If decryption succeeds, OnDecrypt MUST set the resulting plaintext data key on the output DecryptionMaterials and return the output DecryptionMaterials.
        String objectKey = appendTestSuffix("aes-keyring-aes-gcm-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .encryptionAlgorithm(suite)
            .create();

        // AES/GCM: succeeds
        client.put(objectKey, BODY);
        assertEquals(BODY, client.get(objectKey));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void keyProviderInfoMustChooseTheWrappingAlgorithm(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#ondecrypt
        //= type=test
        //# The AesKeyring MUST choose the wrapping algorithm from the Key Provider Info of the Encrypted Data Key, using the table in [Supported Wrapping Algorithms](#supported-wrapping-algorithms).
        String objectKey = appendTestSuffix("aes-keyring-choose-wrap-alg-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .legacyWrappingAlgorithms(true)
            .legacyUnauthenticatedModes(true)
            .create();
        client.put(objectKey, BODY);

        // Key Provider Info "AES/GCM" of an AES/GCM encrypted data key: succeeds
        assertEquals(BODY, client.get(objectKey));

        // Key Provider Info "AESWrap" of an AES/GCM encrypted data key: fails
        client.getFails(copyWithMetadata(objectKey, "aeswrap", "x-amz-wrap-alg", "AESWrap"));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void aesGcmMustDecryptWithAesGcm(LanguageServerTarget language) throws GeneralSecurityException {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#aes-gcm
        //= type=test
        //# When AES/GCM is selected, OnDecrypt MUST decrypt the [encrypted data key ciphertext](../structures.md#ciphertext) using AES-GCM.
        // Legacy wrapping algorithms are enabled, so AESWrap is there to be picked by mistake.
        EncryptionAlgorithm suite = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-gcm-selected-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .legacyWrappingAlgorithms(true)
            .legacyUnauthenticatedModes(true)
            .create();
        client.put(objectKey, BODY);
        byte[] dataKey = unwrap(wrappingKey, storedEncryptedDataKey(objectKey, suite), aad(suite));

        // AES/GCM selected, encrypted data key ciphertext made with AES-GCM: succeeds
        assertEquals(BODY, client.get(objectKey));

        // AES/GCM selected, encrypted data key ciphertext made with AESWrap: fails
        byte[] aesWrapped = aesWrap(wrappingKey, dataKey);
        client.getFails(copyWithEncryptedDataKey(objectKey, "aeswrap-ciphertext", suite, aesWrapped));
    }

    @ParameterizedTest(name = "{displayName} {1} for {0}")
    @MethodSource("serversAndUnknownKeyProviderInfos")
    void unknownKeyProviderInfoMustFail(LanguageServerTarget language, Example<String> keyProviderInfo)
        throws GeneralSecurityException {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#ondecrypt
        //= type=test
        //# If the Key Provider Info is not "AES/GCM", "AESWrap", or "AES", OnDecrypt MUST throw an exception.
        EncryptionAlgorithm suite = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-unknown-wrap-alg-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create();
        client.put(objectKey, BODY);

        // Key Provider Info is "AES/GCM": succeeds
        assertEquals(BODY, client.get(objectKey));

        // Key Provider Info is not "AES/GCM", "AESWrap", or "AES": fails
        client.getFails(copyWithMetadata(objectKey, "unknown", "x-amz-wrap-alg", keyProviderInfo.value()));

        // Key Provider Info is not "AES/GCM", "AESWrap", or "AES", encrypted data key ciphertext made with AES: fails
        // A keyring that falls through to AES would decrypt this data key.
        byte[] dataKey = unwrap(wrappingKey, storedEncryptedDataKey(objectKey, suite), aad(suite));
        String aesCiphertext = copyWithEncryptedDataKey(objectKey, "aes-ciphertext", suite, aesEcb(wrappingKey, dataKey));
        client.getFails(copyWithMetadata(aesCiphertext, "unknown", "x-amz-wrap-alg", keyProviderInfo.value()));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void decryptionMustUseThePrimaryWrappingKey(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#decryption-key-selection
        //= type=test
        //# If no entry matches, or no additional decryption key material is configured, OnDecrypt MUST select the primary wrapping key.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#aes-gcm
        //= type=test
        //# - The cipher key MUST be the selected decryption key.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#ondecrypt
        //= type=test
        //# If decryption fails, OnDecrypt MUST throw an exception and MUST NOT set the plaintext data key.
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-primary-key-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create()
            .put(objectKey, BODY);

        // primary wrapping key is the key that encrypted the data key: succeeds
        AesKeyringClient sameKey = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create();
        assertEquals(BODY, sameKey.get(objectKey));

        // primary wrapping key is another key: fails
        AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .create()
            .getFails(objectKey);
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("serversWithMaterialsDescription")
    void mismatchedMaterialsDescriptionOfThePrimaryWrappingKey(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#decryption-key-selection
        //= type=test
        //# OnDecrypt SHOULD throw an exception if it selects the primary wrapping key and the Materials Description in the decryption materials does not match the one provided on initialization.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#decryption-key-selection
        //= type=test
        //# If rejecting a mismatched Materials Description would be a breaking change for an existing implementation, OnDecrypt MUST NOT throw for this reason.
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-matdesc-mismatch-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .materialsDescription(MATERIALS_DESCRIPTION)
            .create()
            .put(objectKey, BODY);

        // Materials Description in the decryption materials matches the one provided on initialization: succeeds
        AesKeyringClient matching = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .materialsDescription(MATERIALS_DESCRIPTION)
            .create();
        assertEquals(BODY, matching.get(objectKey));

        AesKeyringClient mismatched = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .materialsDescription(OTHER_MATERIALS_DESCRIPTION)
            .create();
        if (REJECTS_MISMATCHED_MATERIALS_DESCRIPTION.contains(language.getLanguageName())) {
            // Materials Description in the decryption materials does not match the one provided on initialization: fails
            mismatched.getFails(objectKey);
        } else {
            // Materials Description does not match, where rejecting it would be a breaking change: succeeds
            assertEquals(BODY, mismatched.get(objectKey));
        }
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("serversWithAdditionalDecryptionKeyMaterial")
    void additionalDecryptionKeyMaterialMayBeSupported(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#initialization
        //= type=test
        //# The AesKeyring MAY support additional decryption key material, represented as a map from Materials Description to AES wrapping key.
        byte[] wrappingKey = randomWrappingKey();
        String withAdditional = appendTestSuffix("aes-keyring-additional-key-" + language);
        String withoutAdditional = appendTestSuffix("aes-keyring-no-additional-key-" + language);

        // additional decryption key material provided: succeeds
        AesKeyringClient additional = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .additionalDecryptionKey(OTHER_MATERIALS_DESCRIPTION, randomWrappingKey())
            .create();
        additional.put(withAdditional, BODY);
        assertEquals(BODY, additional.get(withAdditional));

        // additional decryption key material not provided: succeeds
        AesKeyringClient primaryOnly = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create();
        primaryOnly.put(withoutAdditional, BODY);
        assertEquals(BODY, primaryOnly.get(withoutAdditional));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("serversWithAdditionalDecryptionKeyMaterial")
    void matchingMaterialsDescriptionMustSelectTheAdditionalKey(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#decryption-key-selection
        //= type=test
        //# If additional decryption key material is configured and the Materials Description in the decryption materials exactly matches an entry, OnDecrypt MUST select the AES key associated with that entry.
        byte[] oldKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-select-additional-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(oldKey)
            .materialsDescription(MATERIALS_DESCRIPTION)
            .create()
            .put(objectKey, BODY);

        // Materials Description in the decryption materials exactly matches an entry: succeeds
        AesKeyringClient matchingEntry = AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .materialsDescription(OTHER_MATERIALS_DESCRIPTION)
            .additionalDecryptionKey(MATERIALS_DESCRIPTION, oldKey)
            .create();
        assertEquals(BODY, matchingEntry.get(objectKey));

        // Materials Description in the decryption materials matches no entry: fails
        AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .materialsDescription(OTHER_MATERIALS_DESCRIPTION)
            .additionalDecryptionKey(OTHER_MATERIALS_DESCRIPTION, oldKey)
            .create()
            .getFails(objectKey);
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("serversWithAdditionalDecryptionKeyMaterial")
    void materialsDescriptionsMustMatchOnlyWithTheSameKeysAndValues(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#decryption-key-selection
        //= type=test
        //# Two Materials Descriptions MUST be considered a match if and only if they contain exactly the same keys and values, regardless of entry order.
        Map<String, String> written = orderedMap("purpose", "aes-keyring-test", "owner", "test-server");
        byte[] oldKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-matdesc-match-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(oldKey)
            .materialsDescription(written)
            .create()
            .put(objectKey, BODY);

        // entry with the same keys and values in another order: succeeds
        AesKeyringClient reordered = AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .materialsDescription(OTHER_MATERIALS_DESCRIPTION)
            .additionalDecryptionKey(orderedMap("owner", "test-server", "purpose", "aes-keyring-test"), oldKey)
            .create();
        assertEquals(BODY, reordered.get(objectKey));

        // entry with one key fewer: fails
        AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .materialsDescription(OTHER_MATERIALS_DESCRIPTION)
            .additionalDecryptionKey(Map.of("purpose", "aes-keyring-test"), oldKey)
            .create()
            .getFails(objectKey);

        // entry with the same keys and another value: fails
        AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .materialsDescription(OTHER_MATERIALS_DESCRIPTION)
            .additionalDecryptionKey(orderedMap("purpose", "aes-keyring-test", "owner", "someone-else"), oldKey)
            .create()
            .getFails(objectKey);
    }

    @ParameterizedTest(name = "{displayName} {1} for {0}")
    @MethodSource("serversWithAdditionalDecryptionKeyMaterialAndInvalidWrappingKeys")
    void additionalDecryptionKeyMustSatisfyTheWrappingKeyRequirements(
        LanguageServerTarget language, Example<byte[]> invalidKey) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#decryption-key-selection
        //= type=test
        //# Each additional decryption key MUST satisfy the wrapping-key requirements defined in [Initialization](#initialization).
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-additional-key-length-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create()
            .put(objectKey, BODY);

        // additional decryption key contains 256 bits of key material: succeeds
        AesKeyringClient validAdditional = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .additionalDecryptionKey(OTHER_MATERIALS_DESCRIPTION, randomWrappingKey())
            .create();
        assertEquals(BODY, validAdditional.get(objectKey));

        // additional decryption key has any other length: fails, when the client is created or when it decrypts.
        // Its entry matches no Materials Description, so only the length check can fail it.
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .additionalDecryptionKey(OTHER_MATERIALS_DESCRIPTION, invalidKey.value())
            .checkCreateOrGetFails(objectKey)
            .unlessKnownBug(ADDITIONAL_KEY_LENGTH_UNCHECKED);
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void aesGcmDecryptMustVerifyTheTag(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#aes-gcm
        //= type=test
        //# OnDecrypt MUST verify the AES-GCM authentication tag before setting the plaintext data key.
        String objectKey = appendTestSuffix("aes-keyring-tag-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .create();
        client.put(objectKey, BODY);
        byte[] edk = storedEncryptedDataKey(objectKey, ALG_AES_256_GCM_IV12_TAG16_NO_KDF);

        // AES-GCM authentication tag is the one AES-GCM made: succeeds
        assertEquals(BODY, client.get(objectKey));

        // AES-GCM authentication tag has its last byte changed: fails
        edk[edk.length - 1] ^= 1;
        client.checkGetFails(copyWithEncryptedDataKey(objectKey, "bad-tag", ALG_AES_256_GCM_IV12_TAG16_NO_KDF, edk))
            .unlessKnownBug(KEY_UNWRAP_TAG_UNCHECKED);
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void aesGcmDecryptIvMustBeTheFirst12Bytes(LanguageServerTarget language) throws GeneralSecurityException {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#aes-gcm
        //= type=test
        //# - The IV MUST be the first 12 bytes of the encrypted data key ciphertext.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#aes-gcm
        //= type=test
        //# - The ciphertext and authentication tag MUST be the remaining bytes of the encrypted data key ciphertext.
        EncryptionAlgorithm suite = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-iv-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create();
        client.put(objectKey, BODY);
        byte[] dataKey = unwrap(wrappingKey, storedEncryptedDataKey(objectKey, suite), aad(suite));

        // first 12 bytes are a new IV, and the remaining bytes the data key encrypted under it: succeeds
        byte[] newIv = wrap(wrappingKey, randomIv(), 128, aad(suite), dataKey);
        assertEquals(BODY, client.get(copyWithEncryptedDataKey(objectKey, "new-iv", suite, newIv)));

        // first 12 bytes are not the IV that encrypted the remaining bytes: fails
        byte[] changedIv = storedEncryptedDataKey(objectKey, suite);
        changedIv[0] ^= 1;
        client.getFails(copyWithEncryptedDataKey(objectKey, "changed-iv", suite, changedIv));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void aesGcmDecryptTagMustBe128Bits(LanguageServerTarget language) throws GeneralSecurityException {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#aes-gcm
        //= type=test
        //# - The authentication tag length MUST be 128 bits.
        EncryptionAlgorithm suite = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-tag-length-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create();
        client.put(objectKey, BODY);
        byte[] dataKey = unwrap(wrappingKey, storedEncryptedDataKey(objectKey, suite), aad(suite));

        // authentication tag length is 128 bits: succeeds
        byte[] tag128 = wrap(wrappingKey, randomIv(), 128, aad(suite), dataKey);
        assertEquals(BODY, client.get(copyWithEncryptedDataKey(objectKey, "tag-128", suite, tag128)));

        // authentication tag length is 96 bits: fails
        byte[] tag96 = wrap(wrappingKey, randomIv(), 96, aad(suite), dataKey);
        client.getFails(copyWithEncryptedDataKey(objectKey, "tag-96", suite, tag96));
    }

    @ParameterizedTest(name = "{displayName} {1} for {0}")
    @MethodSource("serversAndSuites")
    void aesGcmDecryptAadMustBeTheContentCipherIdentifier(LanguageServerTarget language, EncryptionAlgorithm suite)
        throws GeneralSecurityException {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#aes-gcm
        //= type=test
        //# - The AAD MUST be the UTF-8 encoding of the content-cipher identifier defined by the algorithm suite in the [decryption materials](../structures.md#decryption-materials).
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-decrypt-aad-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .encryptionAlgorithm(suite)
            .create();
        client.put(objectKey, BODY);
        byte[] dataKey = unwrap(wrappingKey, storedEncryptedDataKey(objectKey, suite), aad(suite));

        // AAD is the content-cipher identifier of the object's algorithm suite: succeeds
        byte[] suiteAad = wrap(wrappingKey, randomIv(), 128, aad(suite), dataKey);
        assertEquals(BODY, client.get(copyWithEncryptedDataKey(objectKey, "suite-aad", suite, suiteAad)));

        // AAD is the content-cipher identifier of the other algorithm suite: fails
        byte[] otherAad = wrap(wrappingKey, randomIv(), 128, aad(otherSuite(suite)), dataKey);
        client.checkGetFails(copyWithEncryptedDataKey(objectKey, "other-aad", suite, otherAad))
            .unlessKnownBug(KEY_UNWRAP_TAG_UNCHECKED);
    }

    @ParameterizedTest(name = "{displayName} {1} for {0}")
    @MethodSource("serversAndSuites")
    void onEncryptMustEncryptTheDataKeyWithAesGcm(LanguageServerTarget language, EncryptionAlgorithm suite)
        throws GeneralSecurityException {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# OnEncrypt MUST encrypt the plaintext data key using AES-GCM.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# - The cipher key MUST be the configured wrapping key.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# - The authentication tag length MUST be 128 bits.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# - The AAD MUST be the UTF-8 encoding of the content-cipher identifier defined by the algorithm suite in the encryption materials.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# If AES-GCM encryption succeeds, OnEncrypt MUST add an [encrypted data key](../structures.md#encrypted-data-key) to the output encryption materials.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# - The Ciphertext MUST be a single byte sequence formed by concatenating, in order, the bytes representing the IV, the AES-GCM ciphertext, and the authentication tag.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# The generated plaintext data key MUST have the data-key length specified by the algorithm suite in the encryption materials.
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-edk-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .encryptionAlgorithm(suite)
            .create()
            .put(objectKey, BODY);
        byte[] edk = storedEncryptedDataKey(objectKey, suite);

        // Ciphertext is the 12-byte IV, then the AES-GCM ciphertext of the data key and its 16-byte tag
        assertEquals(IV_LENGTH + DATA_KEY_LENGTH + TAG_LENGTH, edk.length);
        // AES-GCM with the configured wrapping key, a 128-bit tag and the suite's content-cipher identifier as AAD:
        // decrypts to a data key of the suite's 256-bit length
        assertEquals(DATA_KEY_LENGTH, unwrap(wrappingKey, edk, aad(suite)).length);
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void onEncryptPlaintextMustBeTheDataKey(LanguageServerTarget language) throws GeneralSecurityException {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# - The plaintext MUST be the plaintext data key in the encryption materials.
        // With the non-committing suite, the data key is the content key, so it decrypts the object's body.
        EncryptionAlgorithm suite = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-plaintext-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create()
            .put(objectKey, BODY);
        byte[] dataKey = unwrap(wrappingKey, storedEncryptedDataKey(objectKey, suite), aad(suite));

        // plaintext of the encrypted data key is the key that encrypted the object's body
        byte[] contentIv = Base64.getDecoder().decode(storedMetadata(objectKey).get("x-amz-iv"));
        Cipher content = Cipher.getInstance("AES/GCM/NoPadding");
        content.init(Cipher.DECRYPT_MODE, new SecretKeySpec(dataKey, "AES"), new GCMParameterSpec(128, contentIv));
        assertEquals(BODY, new String(content.doFinal(storedBody(objectKey)), StandardCharsets.UTF_8));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void onEncryptMustGenerateADataKey(LanguageServerTarget language) throws GeneralSecurityException {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# If the input encryption materials do not contain a plaintext data key, OnEncrypt MUST generate one using a cryptographically secure random number generator.
        EncryptionAlgorithm suite = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
        byte[] wrappingKey = randomWrappingKey();
        String first = appendTestSuffix("aes-keyring-data-key-1-" + language);
        String second = appendTestSuffix("aes-keyring-data-key-2-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create();
        client.put(first, BODY);
        client.put(second, BODY);

        // plaintext data key generated for each object: the two differ
        assertFalse(Arrays.equals(
            unwrap(wrappingKey, storedEncryptedDataKey(first, suite), aad(suite)),
            unwrap(wrappingKey, storedEncryptedDataKey(second, suite), aad(suite))));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("servers")
    void ivMustBeFreshForEachDataKeyEncryption(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# - The IV MUST be a fresh 12-byte value generated by a cryptographically secure random number generator for each data key encryption.
        EncryptionAlgorithm suite = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
        String first = appendTestSuffix("aes-keyring-iv-1-" + language);
        String second = appendTestSuffix("aes-keyring-iv-2-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .create();
        client.put(first, BODY);
        client.put(second, BODY);

        // IV of each data key encryption: the two differ
        assertFalse(Arrays.equals(
            Arrays.copyOf(storedEncryptedDataKey(first, suite), IV_LENGTH),
            Arrays.copyOf(storedEncryptedDataKey(second, suite), IV_LENGTH)));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("serversWithEncryptionContextOnEncrypt")
    void encryptionContextMustNotEncryptTheDataKey(LanguageServerTarget language) throws GeneralSecurityException {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# The AesKeyring MUST NOT use the [encryption context](../structures.md#encryption-context) to encrypt the data key.
        EncryptionAlgorithm suite = ALG_AES_256_GCM_IV12_TAG16_NO_KDF;
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-encryption-context-" + language);
        AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create()
            .putWithEncryptionContext(objectKey, BODY, ENCRYPTION_CONTEXT);

        byte[] dataKey = unwrap(wrappingKey, storedEncryptedDataKey(objectKey, suite), aad(suite));
        AesKeyringClient reader = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .create();

        // encrypted data key of an object with an encryption context, encrypted with only the suite's AAD: succeeds
        assertEquals(DATA_KEY_LENGTH, dataKey.length);
        assertEquals(BODY, reader.get(objectKey));

        // encrypted data key encrypted with the encryption context added to the AAD: fails
        byte[] withContext = wrap(wrappingKey, randomIv(), 128, aad(suite) + ENCRYPTION_CONTEXT_JSON, dataKey);
        reader.getFails(copyWithEncryptedDataKey(objectKey, "context-aad", suite, withContext));
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("serversThatTakeAnEncryptionContextOnEncrypt")
    void nonEmptyEncryptionContextOnEncrypt(LanguageServerTarget language) {
        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# If the input encryption materials contain a non-empty encryption context, OnEncrypt SHOULD throw an exception.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=test
        //# If throwing an exception would be a breaking change for an existing implementation, OnEncrypt MUST NOT throw solely because the encryption context is non-empty.

        //= specification/s3-encryption/materials/s3-aes-keyring.md#onencrypt
        //= type=exception
        //= reason=A server returns no log lines, so no test can see the warning.
        //# If throwing an exception would be a breaking change for an existing implementation, OnEncrypt MUST emit a warning that the encryption context provides no security benefit when using the AesKeyring.
        String withoutContext = appendTestSuffix("aes-keyring-no-context-" + language);
        String withContext = appendTestSuffix("aes-keyring-context-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(randomWrappingKey())
            .create();

        // encryption context is empty: succeeds
        client.put(withoutContext, BODY);
        assertEquals(BODY, client.get(withoutContext));

        if (REJECTS_ENCRYPTION_CONTEXT_ON_ENCRYPT.contains(language.getLanguageName())) {
            // input encryption materials contain a non-empty encryption context: fails
            assertThrows(S3ECTestServerException.class,
                () -> client.putWithEncryptionContext(withContext, BODY, ENCRYPTION_CONTEXT));
        } else {
            // non-empty encryption context, where throwing would be a breaking change: succeeds
            client.putWithEncryptionContext(withContext, BODY, ENCRYPTION_CONTEXT);
            assertEquals(BODY, client.get(withContext));
        }
    }

    @ParameterizedTest(name = "{displayName} for {0}")
    @MethodSource("serversWithRangedGets")
    void rangedGetOfACommittingObjectUsesTheCommittingSuiteAad(LanguageServerTarget language)
        throws GeneralSecurityException {
        // A ranged get of a committing object decrypts with ALG_AES_256_CTR_HKDF_SHA512_COMMIT_KEY.
        // No spec rule names that suite's AAD. Java uses "115", the AAD of the suite that encrypted the object.
        EncryptionAlgorithm suite = ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY;
        byte[] wrappingKey = randomWrappingKey();
        String objectKey = appendTestSuffix("aes-keyring-ranged-get-" + language);
        AesKeyringClient client = AesKeyringClient.builder(language)
            .wrappingKey(wrappingKey)
            .encryptionAlgorithm(suite)
            .legacyUnauthenticatedModes(true)
            .create();
        client.put(objectKey, BODY);
        byte[] dataKey = unwrap(wrappingKey, storedEncryptedDataKey(objectKey, suite), aad(suite));

        // ranged get, data key encrypted with "115" as the AAD: succeeds
        assertEquals(BODY.substring(0, RANGE_LENGTH), client.getRange(objectKey, RANGE));

        // ranged get, data key encrypted with the non-committing suite's AAD: fails
        byte[] otherAad = wrap(wrappingKey, randomIv(), 128, aad(otherSuite(suite)), dataKey);
        client.checkGetRangeFails(copyWithEncryptedDataKey(objectKey, "ranged-other-aad", suite, otherAad), RANGE)
            .unlessKnownBug(KEY_UNWRAP_TAG_UNCHECKED);
    }

    /** The content-cipher identifier that the AES keyring uses as the AES-GCM AAD. */
    private static String aad(EncryptionAlgorithm suite) {
        return suite == ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY ? "115" : "AES/GCM/NoPadding";
    }

    private static EncryptionAlgorithm otherSuite(EncryptionAlgorithm suite) {
        return suite == ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY
            ? ALG_AES_256_GCM_IV12_TAG16_NO_KDF
            : ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY;
    }

    /** The metadata key of the encrypted data key: V3 objects use x-amz-3, V2 objects x-amz-key-v2. */
    private static String encryptedDataKeyName(EncryptionAlgorithm suite) {
        return suite == ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY ? "x-amz-3" : "x-amz-key-v2";
    }

    private static byte[] randomWrappingKey() {
        byte[] key = new byte[AES_256_KEY_LENGTH];
        RANDOM.nextBytes(key);
        return key;
    }

    private static byte[] randomIv() {
        byte[] iv = new byte[IV_LENGTH];
        RANDOM.nextBytes(iv);
        return iv;
    }

    /** The IV, then the AES-GCM ciphertext and tag of the data key. */
    private static byte[] wrap(byte[] wrappingKey, byte[] iv, int tagBits, String aad, byte[] dataKey)
        throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(wrappingKey, "AES"), new GCMParameterSpec(tagBits, iv));
        cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        byte[] ciphertext = cipher.doFinal(dataKey);
        byte[] edk = Arrays.copyOf(iv, iv.length + ciphertext.length);
        System.arraycopy(ciphertext, 0, edk, iv.length, ciphertext.length);
        return edk;
    }

    /** The data key encrypted with AES in ECB mode and PKCS #7 padding, as the SDK for Java v1 EncryptionOnly mode does. */
    private static byte[] aesEcb(byte[] wrappingKey, byte[] dataKey) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/ECB/PKCS5Padding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(wrappingKey, "AES"));
        return cipher.doFinal(dataKey);
    }

    private static byte[] aesWrap(byte[] wrappingKey, byte[] dataKey) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AESWrap");
        cipher.init(Cipher.WRAP_MODE, new SecretKeySpec(wrappingKey, "AES"));
        return cipher.wrap(new SecretKeySpec(dataKey, "AES"));
    }

    /** A Materials Description whose entries keep the order given. */
    private static Map<String, String> orderedMap(String key1, String value1, String key2, String value2) {
        Map<String, String> map = new LinkedHashMap<>();
        map.put(key1, value1);
        map.put(key2, value2);
        return map;
    }

    private static byte[] unwrap(byte[] wrappingKey, byte[] edk, String aad) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(wrappingKey, "AES"),
            new GCMParameterSpec(TAG_LENGTH * 8, edk, 0, IV_LENGTH));
        cipher.updateAAD(aad.getBytes(StandardCharsets.UTF_8));
        return cipher.doFinal(edk, IV_LENGTH, edk.length - IV_LENGTH);
    }

    private static Map<String, String> storedMetadata(String objectKey) {
        return S3.getObjectMetadata(BUCKET, objectKey).getUserMetadata();
    }

    private static byte[] storedBody(String objectKey) {
        try (S3Object object = S3.getObject(BUCKET, objectKey)) {
            return object.getObjectContent().readAllBytes();
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static byte[] storedEncryptedDataKey(String objectKey, EncryptionAlgorithm suite) {
        String edk = storedMetadata(objectKey).get(encryptedDataKeyName(suite));
        assertNotNull(edk, objectKey + " has no " + encryptedDataKeyName(suite) + " metadata");
        return Base64.getDecoder().decode(edk);
    }

    /** x-amz-wrap-alg of a V2 object, or x-amz-w of a V3 object with its "02" written out. */
    private static String storedKeyProviderInfo(String objectKey, EncryptionAlgorithm suite) {
        Map<String, String> metadata = storedMetadata(objectKey);
        if (suite == ALG_AES_256_GCM_HKDF_SHA512_COMMIT_KEY) {
            String compressed = metadata.get("x-amz-w");
            return "02".equals(compressed) ? "AES/GCM" : compressed;
        }
        return metadata.get("x-amz-wrap-alg");
    }

    private static Map<String, String> storedMaterialsDescription(String objectKey) {
        String matdesc = storedMetadata(objectKey).get("x-amz-matdesc");
        if (matdesc == null) {
            return Map.of();
        }
        try {
            return JSON.readValue(matdesc, new TypeReference<Map<String, String>>() { });
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static String copyWithEncryptedDataKey(String objectKey, String name, EncryptionAlgorithm suite, byte[] edk) {
        return copyWithMetadata(objectKey, name, encryptedDataKeyName(suite), Base64.getEncoder().encodeToString(edk));
    }

    /** Writes a copy of the object with one metadata value changed, and returns the copy's key. */
    private static String copyWithMetadata(String objectKey, String name, String metadataKey, String value) {
        byte[] body = storedBody(objectKey);
        Map<String, String> userMetadata = new HashMap<>(storedMetadata(objectKey));
        userMetadata.put(metadataKey, value);
        ObjectMetadata metadata = new ObjectMetadata();
        metadata.setUserMetadata(userMetadata);
        metadata.setContentLength(body.length);
        String copyKey = objectKey + "-" + name;
        S3.putObject(BUCKET, copyKey, new ByteArrayInputStream(body), metadata);
        return copyKey;
    }
}

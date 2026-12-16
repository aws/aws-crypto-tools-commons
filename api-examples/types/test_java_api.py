import unittest

import java_api

K = "software.amazon.cryptography.materialproviders.keyrings."
C = "software.amazon.cryptography.materialproviders.cmm."


def way(kind, name, parameters, option=None):
    return {"id": name, "option": option, "kind": kind, "parameters": parameters}


# Two APIs from a surface.json: a keyring with a builder, and a CMM with only a factory.
SURFACE = {"library": "mpl", "apis": [
    {"id": "raw-aes-keyring", "group": "Keyrings", "name": "Raw AES keyring", "type": K + "RawAesKeyring", "ways": [
        way("constructor", "builder", []),
        way("setter", "wrappingKey", [["byte[]"], [K[:-len("keyrings.")] + "SecretBytes"]], "wrappingKey"),
        way("setter", "grantTokens", [["java.util.Collection<java.lang.String>"], ["java.lang.String[]"]],
            "grantTokens")]},
    {"id": "default-cryptographic-materials-manager", "group": "CMMs", "name": "Default CMM",
     "type": C + "DefaultCryptographicMaterialsManager",
     "ways": [way("constructor", "create", [[K[:-len("keyrings.")] + "Keyring"]])]},
    {"id": "aws-kms-hierarchical-keyring", "group": "Keyrings", "name": "AWS KMS hierarchical keyring",
     "type": K + "AwsKmsHierarchicalKeyring", "ways": [way("constructor", "builder", []),
                                                       way("setter", "ttl", [["java.time.Duration"]], "ttl")]},
    {"id": "encryption-context", "group": "Structures", "name": "Encryption context",
     "type": "software.amazon.cryptography.materialproviders.EncryptionContext", "ways": [
         way("constructor", "empty", []),
         way("constructor", "fromMap", [["java.util.Map<java.lang.String, java.lang.String>"]]),
         way("setter", "with", [["java.lang.String", "java.lang.String"]], "with")]},
    # An API with nothing to set shows no options, so it is left out.
    {"id": "no-options-keyring", "group": "Keyrings", "name": "No options keyring", "type": K + "NoOptionsKeyring",
     "ways": [way("constructor", "builder", [])]},
]}


class Apis(unittest.TestCase):
    def setUp(self):
        self.apis = {a["java_id"]: a for a in java_api.apis_of(SURFACE)}

    def test_each_setter_is_an_option_keyed_like_the_other_languages(self):
        api = self.apis["raw-aes-keyring"]
        self.assertEqual([o["key"] for o in api["options"]],
                         ["mpl|raw-aes-keyring|wrappingKey", "mpl|raw-aes-keyring|grantTokens"])
        self.assertEqual(api["options"][0]["takes"], "byte[] | SecretBytes")
        self.assertEqual(api["options"][1]["takes"], "Collection<String> | String[]")
        self.assertEqual(api["shown"], "RawAesKeyring.builder()")

    def test_an_api_with_no_builder_takes_its_factorys_parameter(self):
        api = self.apis["default-cryptographic-materials-manager"]
        self.assertEqual(api["id"], "default-cmm")
        self.assertEqual(api["shown"], "DefaultCryptographicMaterialsManager")
        (opt,) = api["options"]
        self.assertEqual((opt["key"], opt["ctor"], opt["setter"]), ("mpl|default-cmm|keyring", "create", None))

    def test_the_smithy_id_and_member_win_over_the_java_names(self):
        api = self.apis["aws-kms-hierarchical-keyring"]
        self.assertEqual(api["id"], "hierarchical-keyring")
        self.assertEqual(api["options"][0]["key"], "mpl|hierarchical-keyring|ttlSeconds")

    def test_a_member_matches_without_case(self):
        self.assertEqual(java_api.member("mpl", "required-encryption-context-cmm", "underlyingCmm"), "underlyingCMM")

    def test_a_structures_factories_and_withers_are_options(self):
        api = self.apis["encryption-context"]
        self.assertEqual(api["shown"], "EncryptionContext")
        self.assertEqual(api["start"], "software.amazon.cryptography.materialproviders.EncryptionContext.empty()")
        self.assertEqual([(o["name"], o["ctor"], o["setter"]) for o in api["options"]],
                         [("with", None, "with"), ("fromMap", "fromMap", None)])
        self.assertEqual(api["options"][0]["takes"], "String, String")

    def test_an_api_with_no_options_is_left_out(self):
        self.assertNotIn("no-options-keyring", self.apis)


if __name__ == "__main__":
    unittest.main()

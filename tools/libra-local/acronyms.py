import re


LETTER_NAMES = dict(zip(
    "ABCDEFGHIJKLMNOPQRSTUVWXYZ",
    ("a", "bê", "cê", "dê", "e", "éfe", "gê", "agá", "i", "jota", "cá", "éle",
     "ême", "êne", "o", "pê", "quê", "érre", "ésse", "tê", "u", "vê", "dáblio", "xis", "ípsilon", "zê"),
))

# Uppercase alone cannot distinguish an acronym from a word or an identifier.
# Known words stay intact; existing speech hints are applied before this fallback.
UPPERCASE_WORDS = {
    "AWAITING", "ANALYSIS",
    "GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "CONNECT", "TRACE",
    "PENDING", "RECEIVED", "SETTLED", "UNSETTLED", "BLOCKED", "REVOKED",
    "FAILED", "ERROR", "SUCCESS", "OPEN", "CLOSED", "DONE", "READY", "RUNNING",
    "ACTIVE", "INACTIVE", "APPROVED", "REJECTED", "REFUNDED", "EXTERNAL",
    "STATUS", "TRUE", "FALSE", "NULL", "SELECT", "INSERT", "UPDATE", "FROM", "WHERE",
    "PARA", "COM", "SEM", "TESTE", "TESTES", "CODIGO", "LOCAL", "BASE",
}


def normalize_acronyms(text):
    def spell(match):
        word = match[0]
        if word in UPPERCASE_WORDS or (len(word) >= 6 and re.fullmatch(r"[A-F]+", word)):
            return word
        return " ".join(LETTER_NAMES[letter] for letter in word)

    # Only short standalone alphabetic tokens qualify, never ID segments, paths,
    # mixed alphanumeric values, hashes or members of compound identifiers.
    return re.sub(r"(?<![\w/.-])[A-Z]{2,8}(?![\w/-]|\.[A-Za-z0-9])", spell, text)

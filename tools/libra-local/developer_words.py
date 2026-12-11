import re


# Spelling hints for the Portuguese frontend, not translations or IPA.
DEVELOPER_WORDS = {
    "credit": "cré-di-ti", "debit": "débit",
    "code": "côud", "title": "táitol", "detail": "ditêil", "details": "ditêils",
    "sync": "sínc", "draft": "dráft", "lint": "línt", "deploy": "diplói",
    "branch": "bréntch", "commit": "comít", "push": "púch", "pull": "púl",
    "merge": "mârdj", "rebase": "ribêis", "diff": "díf", "patch": "pétch",
    "build": "bíld", "debug": "dibâg", "bug": "bâg", "release": "rilís",
    "request": "ricuést", "response": "rispóns", "payload": "pêiloud",
    "header": "héder", "headers": "héders", "body": "bódi", "query": "cuíri",
    "endpoint": "éndpoint", "timeout": "táimaut", "retry": "ritrái",
    "callback": "cólbéc", "webhook": "uébhuc", "token": "tôuken",
    "worker": "uârker", "consumer": "consúmer", "producer": "prodússer",
    "queue": "quiú", "topic": "tópic", "cache": "kéch", "batch": "bétch",
    "stream": "strím", "streaming": "strímin", "buffer": "bâfer",
    "mock": "móc", "fixture": "fícstcher", "assert": "assârt",
    "framework": "frêimuârc", "backend": "béquénd", "frontend": "frânténd",
    "rollback": "rôlbéc", "fallback": "fólbéc", "feature": "fítcher",
    "flag": "flég", "log": "lóg", "logs": "lógs", "Docker": "dóquer",
}


def normalize_developer_words(text):
    pattern = r"(?<![\w])(" + "|".join(sorted(DEVELOPER_WORDS, key=len, reverse=True)) + r")(?![\w])"
    words = {key.lower(): value for key, value in DEVELOPER_WORDS.items()}
    return re.sub(pattern, lambda match: words[match[0].lower()], text, flags=re.IGNORECASE)

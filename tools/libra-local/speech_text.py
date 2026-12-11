import re
from numbers_pt import normalize_technical_text, number_words
from developer_words import normalize_developer_words
from acronyms import normalize_acronyms


def normalize_speech(text):
    operators = {"!==": " diferente de ", "!=": " diferente de ", "<=": " menor ou igual a ", ">=": " maior ou igual a "}
    text = re.sub(r"!==|!=|<=|>=", lambda match: operators[match[0]], text)
    text = re.sub(r"(?<![!<>=])={2,}(?![=>])", "=", text)
    text = re.sub(r"(?<=[^\W_])_+(?=[^\W_])", " ", text)
    number = r"\d+(?:[.,]\d+)?"
    units = {"s": ("segundo", "segundos"), "ms": ("milissegundo", "milissegundos"), "min": ("minuto", "minutos")}
    pattern = rf"(?<![\w.,])({number})(?:\s*[–—-]\s*({number}))?\s*(ms|min|s)(?!\w)"

    def duration(match):
        first, last, unit = match.groups()
        singular, plural = units[unit]
        if last:
            return f"de {number_words(first)} a {number_words(last)} {plural}"
        return f"{number_words(first)} {singular if first in ('1', '1,0', '1.0') else plural}"

    text = re.sub(pattern, duration, text)
    text = re.sub(rf"(?<![\w.,])({number})\s*[–—]\s*({number})(?![\w.,])", lambda m: f"de {number_words(m[1])} a {number_words(m[2])}", text)
    pronunciations = {
        "PR": "pê érre", "MED": "méd", "NSU": "ene ésse u",
        "E2E": "é dois é", "GMUD": "gê múdi", "MLX": "eme éle xis",
        "CPU": "cê pê u", "GPU": "gê pê u", "WAV": "uêiv", "RPC": "érre pê cê",
        "ID": "i dê", "IDs": "i dês", "DICT": "díquiti",
        "CANCELLED": "kânsseld", "CANCELED": "kânsseld", "CREATED": "criêitid",
        "REFUNDING": "rifândin", "COMPLETED": "complítid",
    }
    text = re.sub(r"\b(" + "|".join(pronunciations) + r")\b", lambda m: pronunciations[m[0]], text)
    text = re.sub(r"#(\d+)\b", r"número \1", text)
    text = re.sub(r"\bmain\b", "mêin", text, flags=re.IGNORECASE)
    text = re.sub(r"\binternal\b", "intârnal", text, flags=re.IGNORECASE)
    text = re.sub(r"\bContestation\b", "contêsteichan", text)
    text = re.sub(r"\bPHPStan\b", "pê agá pê stén", text)
    text = text.replace("+", " mais ")
    text = re.sub(r"\by\b", "ípsilon", text)
    text = re.sub(r"\bHTTPS\b", "agá-tê-tê-pê-ésse", text, flags=re.IGNORECASE)
    text = re.sub(r"\bHTTP\b", "agá-tê-tê-pê", text, flags=re.IGNORECASE)
    return normalize_acronyms(normalize_technical_text(normalize_developer_words(text)))

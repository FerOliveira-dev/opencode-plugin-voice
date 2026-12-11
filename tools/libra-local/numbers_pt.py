import re
from datetime import date

from num2words import num2words


def cardinal(value):
    return num2words(int(value), lang="pt_BR")


def digits(value):
    return " ".join(cardinal(digit) for digit in value)


def number_words(value):
    sign = ""
    if value.startswith(("-", "+")):
        sign = "menos " if value[0] == "-" else "mais "
        value = value[1:]
    if re.fullmatch(r"\d{1,3}(?:\.\d{3})+(?:,\d+)?", value):
        value = value.replace(".", "")
    elif re.fullmatch(r"\d{1,3}(?:,\d{3})+\.\d+", value):
        value = value.replace(",", "")
    if value.count(".") + value.count(",") > 1:
        return sign + "".join(" ponto " if part == "." else " vírgula " if part == "," else number_words(part) for part in re.split(r"([.,])", value))
    parts = re.split(r"[,.]", value)
    whole = parts[0]
    words = digits(whole) if (len(whole) > 15 or len(whole) > 1 and whole[0] == "0") else cardinal(whole)
    if len(parts) == 2:
        # Reading the fractional digits individually preserves trailing/leading zeroes.
        words += " vírgula " + digits(parts[1])
    return sign + words


def currency_words(value):
    if re.fullmatch(r"[-+]?\d{1,3}(?:\.\d{3})+(?:,\d+)?", value):
        value = value.replace(".", "")
    elif re.fullmatch(r"[-+]?\d{1,3}(?:,\d{3})+\.\d+", value):
        value = value.replace(",", "")
    parts = re.split(r"[,.]", value)
    if len(parts[0].lstrip("+-")) > 15 or len(parts) > 2 or len(parts) == 2 and len(parts[1]) > 2:
        return number_words(value) + " reais"
    negative = value.startswith("-")
    whole = abs(int(parts[0]))
    cents = int(parts[1].ljust(2, "0")) if len(parts) == 2 else 0
    amount = cardinal(whole)
    unit = "real" if whole == 1 else "reais"
    if whole and whole % 1000000 == 0:
        unit = "de reais"
    result = f"{amount} {unit}"
    if cents:
        fraction = f"{cardinal(cents)} {'centavo' if cents == 1 else 'centavos'}"
        result = f"{result} e {fraction}" if whole else fraction
    return ("menos " if negative else "mais " if value.startswith("+") else "") + result


def date_words(match):
    day, month, year = map(int, match.groups())
    try:
        date(year, month, day)
    except ValueError:
        return match.group()
    months = ("janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro")
    return f"{'primeiro' if day == 1 else cardinal(day)} de {months[month - 1]} de {cardinal(year)}"


def time_words(match):
    hours = int(match[1])
    minutes = int(match[2] or 0)
    if hours > 23 or minutes > 59:
        return match.group()
    hour_words = {1: "uma", 2: "duas", 21: "vinte e uma", 22: "vinte e duas"}.get(hours, cardinal(hours))
    result = f"{hour_words} {'hora' if hours == 1 else 'horas'}"
    if minutes:
        result += f" e {cardinal(minutes)} {'minuto' if minutes == 1 else 'minutos'}"
    return result


def expand_storage_units(text):
    units = {
        "B": ("byte", "bytes"), "b": ("bit", "bits"),
        "kB": ("kilobyte", "kilobytes"), "KB": ("kilobyte", "kilobytes"),
        "MB": ("megabyte", "megabytes"), "GB": ("gigabyte", "gigabytes"),
        "TB": ("terabyte", "terabytes"), "PB": ("petabyte", "petabytes"),
        "kb": ("kilobit", "kilobits"), "Kb": ("kilobit", "kilobits"),
        "Mb": ("megabit", "megabits"), "Gb": ("gigabit", "gigabits"),
        "Tb": ("terabit", "terabits"), "Pb": ("petabit", "petabits"),
        "KiB": ("kibibyte", "kibibytes"), "MiB": ("mebibyte", "mebibytes"),
        "GiB": ("gibibyte", "gibibytes"), "TiB": ("tebibyte", "tebibytes"),
    }
    symbols = "|".join(sorted(units, key=len, reverse=True))
    pattern = rf"(?<!\w)([-+]?\d+(?:[.,]\d+)*)\s*({symbols})(/s)?(?!\w)"

    def replace(match):
        words = number_words(match[1])
        singular, plural = units[match[2]]
        unit = singular if words in ("um", "menos um", "mais um") else plural
        return f"{words} {unit}" + (" por segundo" if match[3] else "")

    return re.sub(pattern, replace, text)


def normalize_numbers(text):
    text = expand_storage_units(text)
    text = re.sub(r"(?<!\w)(\d{1,2})/(\d{1,2})/(\d{4})(?!\w)", date_words, text)
    text = re.sub(r"(?<![\w:])(\d{1,2}):(\d{2})(?![\w:]|:\d)", time_words, text)
    text = re.sub(r"(?<!\w)(versão\s+)?v(\d+(?:\.\d+)*)(?!\w|\.\d)",
                  lambda match: (match[1] or "versão ") + " ponto ".join(number_words(part) for part in match[2].split(".")),
                  text, flags=re.IGNORECASE)
    text = re.sub(r"(?<!\w)(\d+(?:[,.]\d+)?)[×x](?!\w)", lambda match: "uma vez" if match[1] == "1" else ("duas" if match[1] == "2" else number_words(match[1])) + " vezes", text)
    pattern = r"(?<![\w])(?P<currency>R\$\s*)?(?P<number>[-+]?\d+(?:[.,]\d+)*)(?![\w]|[.,]\d)(?P<percent>\s*%)?"

    def replace(match):
        value = match["number"]
        if match["currency"]:
            return currency_words(value)
        result = number_words(value)
        return result + " por cento" if match["percent"] else result

    return re.sub(pattern, replace, text)


def normalize_technical_text(text):
    text = re.sub(r"\bPT[-‑–]BR\b", "português do Brasil", text, flags=re.IGNORECASE)
    text = re.sub(r"\b(HTTPS?)\b", lambda match: "agá tê tê pê" + (" ésse" if match[1].lower().endswith("s") else ""),
                  text, flags=re.IGNORECASE)
    text = re.sub(r"\b([1-5])[xX]{2}\b", lambda match: cardinal(match[1]) + " xis xis", text)
    text = re.sub(r"(?<![\w.,])([0-9]{1,2})\s*h(?:([0-9]{2})(?:min)?)?(?!\w)", time_words, text)
    text = re.sub(r"(?<![\w.,])([0-9]+)\s*[-–—]\s*([0-9]+)(?!\w|[.,]\d)", r"\1 a \2", text)
    text = re.sub(r"\b[xX](?=\s*=)", "xis", text).replace("=", " igual a ")
    text = normalize_numbers(text)
    text = re.sub(r"(?<!\w)R\$(?!\w)", "reais", text).replace("%", " por cento ")
    text = re.sub(r"\d+", lambda match: f" {digits(match[0])} ", text)
    return re.sub(r"\s+([,.!?;:])", r"\1", " ".join(text.split()))

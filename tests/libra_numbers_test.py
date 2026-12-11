import importlib.util
import unittest
from pathlib import Path

script = Path(__file__).parent.parent / "tools/libra-local/synthesize.py"
spec = importlib.util.spec_from_file_location("libra_worker", script)
worker = importlib.util.module_from_spec(spec)
spec.loader.exec_module(worker)


class LibraNormalizationTest(unittest.TestCase):
    def test_credit_is_an_english_word_not_an_acronym(self):
        self.assertEqual(worker.prepare_text(["CREDIT e DEBIT. credit_id."]), "cré-di-ti e débit. cré-di-ti id.")
    def test_comparison_operators_are_read_as_complete_operators(self):
        self.assertEqual(worker.prepare_text(["a!=b. a!==b. a<=2. a>=3."]), "a diferente de b. a diferente de b. a menor ou igual a dois. a maior ou igual a três.")
    def test_repeated_equals_are_read_once(self):
        self.assertEqual(worker.prepare_text(["a == b. a===b. a ==== b."]), "a igual a b. a igual a b. a igual a b.")
    def test_underscores_between_words_become_spaces_without_spelling_status(self):
        self.assertEqual(worker.prepare_text(["AWAITING_ANALYSIS. user_name. code__title. INTERNAL_CREATED."]), "AWAITING ANALYSIS. user name. côud táitol. intârnal criêitid.")

    def test_unknown_acronyms_are_spelled_without_individual_entries(self):
        self.assertEqual(worker.prepare_text(["UUID: API, SDK e XYZ."]), "u u i dê: a pê i, ésse dê cá e xis ípsilon zê.")

    def test_acronym_fallback_preserves_existing_pronunciations_and_words(self):
        self.assertEqual(worker.prepare_text(["DICT, INTERNAL, COMPLETED, HTTP e CODE. GET, PENDING e SETTLED."]), "díquiti, intârnal, complítid, agá-tê-tê-pê e côud. GET, PENDING e SETTLED.")

    def test_acronym_fallback_does_not_spell_identifier_values(self):
        from acronyms import normalize_acronyms
        text = "ABC123 detail_id ABC-DEF ABC/DEF ABC.DEF DEADBEEF 550E8400-E29B-41D4-A716-446655440000"
        self.assertEqual(normalize_acronyms(text), text)

    def test_normalizes_full_request_without_modifying_chunks(self):
        chunks = ["Passaram 33 testes. 1 GB e 2,5%.", "Nina em PT-BR, versão v2.4.2, 1×. HTTP 409 às 16h05."]
        original = chunks.copy()
        self.assertEqual(worker.prepare_text(chunks), "Passaram trinta e três testes. um gigabyte e dois vírgula cinco por cento. Nina em português do Brasil, versão dois ponto quatro ponto dois, uma vez. agá-tê-tê-pê quatrocentos e nove às dezesseis horas e cinco minutos.")
        self.assertEqual(chunks, original)

    def test_preserves_natural_text_and_ignores_empty_chunks(self):
        self.assertEqual(worker.prepare_text(["", "...", "Olá, Nina!", "O pão está quentinho."]), "Olá, Nina! O pão está quentinho.")

    def test_http_letters_are_joined_without_separate_words(self):
        self.assertEqual(worker.prepare_text(["HTTP 409 e HTTPS 200."]), "agá-tê-tê-pê quatrocentos e nove e agá-tê-tê-pê-ésse duzentos.")

    def test_decimal_duration_range_is_explicit(self):
        self.assertEqual(worker.prepare_text(["Primeiro áudio: 0,50–0,94 s. Depois 1 s e 250 ms."]), "Primeiro áudio: de zero vírgula cinco zero a zero vírgula nove quatro segundos. Depois um segundo e duzentos e cinquenta milissegundos.")

    def test_pull_request_summary_preserves_meaning_with_spoken_terms(self):
        result = worker.prepare_text(["PR criada: #86 — Sync manual assíncrono do serviço interno. Base: main. Status: aberta para revisão, não draft. Validação: 874 testes e lint aprovados; bloqueio do E2E local registrado na descrição. Inclui somente o sync interno, sem a alteração de NSU e sem deploy. A GMUD precisa ser preenchida antes da implantação."])
        self.assertIn("pê érre criada: número oitenta e seis", result)
        self.assertIn("sínc manual assíncrono do serviço interno", result)
        self.assertIn("oitocentos e setenta e quatro testes e línt", result)
        self.assertIn("não dráft", result)
        self.assertIn("o sínc interno", result)
        self.assertIn("sem diplói", result)
        self.assertIn("é dois é", result)
        self.assertIn("ene ésse u", result)
        self.assertIn("gê múdi", result)

    def test_e2e_is_read_as_identifier_without_assigning_test_meaning(self):
        self.assertEqual(worker.prepare_text(["ID E2E. Teste E2E. E2E local."]), "i dê é dois é. Teste é dois é. é dois é local.")

    def test_plus_symbol_always_uses_portuguese_mais(self):
        self.assertEqual(worker.prepare_text(["x + y. 2+3. +2. C++."]), "x mais ípsilon. dois mais três. mais dois. C mais mais.")

    def test_isolated_y_uses_portuguese_letter_name_without_changing_words(self):
        self.assertEqual(worker.prepare_text(["y = 2. Python e replay."]), "ípsilon igual a dois. Python e replay.")

    def test_english_terms_use_pronunciation_hints_without_translation(self):
        self.assertEqual(worker.prepare_text(["Base: main. Tipo INTERNAL. Internal e MAIN. sync, draft, lint e deploy."]), "Base: mêin. Tipo intârnal. intârnal e mêin. sínc, dráft, línt e diplói.")

    def test_statuses_and_identifiers_have_pronunciation_hints_not_translations(self):
        self.assertEqual(worker.prepare_text(["IDs e ID. DICT. CANCELLED como CANCELED. CREATED, REFUNDING e COMPLETED. Service Contestation. PHPStan: 59 erros."]), "i dês e i dê. díquiti. kânsseld como kânsseld. criêitid, rifândin e complítid. Service contêsteichan. pê agá pê stén: cinquenta e nove erros.")

    def test_developer_fields_are_pronounced_without_translation(self):
        self.assertEqual(worker.prepare_text(["code, title e detail. CODE e details. request e payload."]), "côud, táitol e ditêil. côud e ditêils. ricuést e pêiloud.")

    def test_glossary_does_not_replace_substrings_or_portuguese_words(self):
        self.assertEqual(worker.prepare_text(["decode, titleCase, detail_id, código e detalhe."]), "decode, titleCase, ditêil id, código e detalhe.")


if __name__ == "__main__":
    unittest.main()

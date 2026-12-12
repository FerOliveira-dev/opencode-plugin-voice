"""Nivelamento de volume em streaming para o worker do Libra TTS.

O Libra começa cada fala alto e vai perdendo volume até o fim. Este módulo
corrige isso por fora do modelo: com uma pequena antecipação (look-ahead) ele
mede o nível do que vem a seguir, reduz o ganho ANTES de um começo forte e
sobe devagar enquanto a voz decai, levando tudo para um nível-alvo.

Funciona com pedaços de qualquer tamanho: o resultado é o mesmo se o áudio
chegar de uma vez ou aos poucos. Latência adicionada: ~70 ms.

O worker é iniciado com um ambiente fechado (pocket.ts), então os ajustes
ficam como constantes aqui, não como variáveis de ambiente.
"""
import numpy as np

ENABLED = True
TARGET_DB = -15.0   # nível-alvo dos picos de fala (dBFS); a fala sai uns 5 dB abaixo disso. Mais negativo = mais baixo.
MAX_BOOST_DB = 12.0  # quanto pode subir um trecho que ficou baixo
MAX_CUT_DB = -20.0   # quanto pode descer um começo forte demais


class Leveler:
    def __init__(self, sample_rate, target_db=TARGET_DB, max_boost_db=MAX_BOOST_DB, max_cut_db=MAX_CUT_DB,
                 lookahead_ms=60, attack_ms=20, release_s=1.5, floor_db=-50.0):
        self.hop = max(1, int(sample_rate * 0.010))  # passos de 10 ms
        self.look = max(1, int(lookahead_ms / 10))
        self.target = float(target_db)
        self.boost = float(max_boost_db)
        self.cut = float(max_cut_db)
        self.floor = float(floor_db)
        hop_s = self.hop / sample_rate
        self.a_att = 1.0 - float(np.exp(-hop_s / (attack_ms / 1000.0)))
        self.a_rel = 1.0 - float(np.exp(-hop_s / release_s))
        self.buf = np.zeros(0, np.float32)
        self.gain_db = None   # ganho atual
        self.last_db = None   # ganho no fim do passo anterior (para a rampa)

    def _hop(self, window):
        """Processa o primeiro passo de `window`, olhando até `look` passos adiante."""
        m = len(window) // self.hop
        levels = 10.0 * np.log10(np.mean(window[: m * self.hop].reshape(m, self.hop) ** 2, axis=1) + 1e-10)
        peak = float(levels.max())
        if peak > self.floor:
            desired = min(max(self.target - peak, self.cut), self.boost)
            if self.gain_db is None:
                self.gain_db = desired                      # primeiro trecho: sem suavização
            elif desired < self.gain_db:
                self.gain_db += (desired - self.gain_db) * self.a_att   # descer rápido
            else:
                self.gain_db += (desired - self.gain_db) * self.a_rel   # subir devagar
        elif self.gain_db is None:
            self.gain_db = 0.0
        if self.last_db is None:
            self.last_db = self.gain_db
        ramp = self.last_db + (self.gain_db - self.last_db) * (np.arange(1, self.hop + 1, dtype=np.float32) / self.hop)
        self.last_db = self.gain_db
        out = window[: self.hop] * (10.0 ** (ramp / 20.0)).astype(np.float32)
        # limitador suave: nada passa de ~0,99
        b = np.abs(out)
        return np.where(b > 0.8, np.sign(out) * (0.8 + 0.19 * np.tanh((b - 0.8) / 0.19)), out).astype(np.float32)

    def _drain(self, final):
        need = (self.look + 1) * self.hop
        parts, pos = [], 0
        while len(self.buf) - pos >= need:
            parts.append(self._hop(self.buf[pos:pos + need]))
            pos += self.hop
        self.buf = self.buf[pos:]
        if final and len(self.buf):
            n = len(self.buf)
            hops = -(-n // self.hop)
            padded = np.concatenate([self.buf, np.zeros(hops * self.hop - n + self.look * self.hop, np.float32)])
            tail = [self._hop(padded[i * self.hop:i * self.hop + need]) for i in range(hops)]
            parts.append(np.concatenate(tail)[:n])
            self.buf = np.zeros(0, np.float32)
        return np.concatenate(parts) if parts else np.zeros(0, np.float32)

    def push(self, audio):
        """Recebe áudio (float, mono) e devolve o que já pode sair (pode ser vazio)."""
        self.buf = np.concatenate([self.buf, np.asarray(audio, np.float32).reshape(-1)])
        return self._drain(False)

    def flush(self):
        """Devolve o que ficou retido no fim da fala."""
        return self._drain(True)


def level_audio(audio, sample_rate):
    """Versão de uma passada só, para o caminho que gera o WAV inteiro."""
    lv = Leveler(sample_rate)
    return np.concatenate([lv.push(audio), lv.flush()])

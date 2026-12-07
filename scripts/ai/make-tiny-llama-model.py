#!/usr/bin/env python3
"""
Writes a TINY llama-architecture GGUF file (about 1 MB) for testing the application's HTTP integration with a REAL llama.cpp
`llama-server` on a machine that has no real model.

IT IS NOT A LANGUAGE MODEL. It has random weights and produces meaningless text. It is useful for checking that llama-server loads a model,
answers /health and /v1/chat/completions, honours the JSON `response_format` grammar, times out, runs out of context, handles concurrent slots and
so on. It says NOTHING about answer quality, accuracy, speed or memory use of a real model. Never report results from it as model quality.

Usage: python3 scripts/ai/make-tiny-llama-model.py OUTPUT.gguf --gguf-py PATH_TO/llama.cpp/gguf-py     (needs numpy)
"""
import argparse
import sys

import numpy as np

parser = argparse.ArgumentParser()
parser.add_argument("output")
parser.add_argument("--gguf-py", required=True, help="the gguf-py directory of a llama.cpp checkout")
parser.add_argument("--context", type=int, default=4096)
parser.add_argument("--scripted", action="store_true", help='make the model answer a fixed, schema-valid JSON reply ("Scripted OK.", no observations, null recommendation) instead of random text')
args = parser.parse_args()
sys.path.insert(0, args.gguf_py)
from gguf import GGUFWriter  # noqa: E402

rng = np.random.default_rng(1234)
N_EMBD, N_LAYER, N_HEAD, N_FF = (384, 1, 4, 128) if args.scripted else (64, 2, 4, 128)

# SentencePiece-style vocabulary: <unk>, <s>, </s>, 256 byte-fallback tokens (so ANY text, including Amharic, can be tokenised), then printable ASCII.
tokens = ["<unk>", "<s>", "</s>"] + [f"<0x{b:02X}>" for b in range(256)]
types = [2, 3, 3] + [6] * 256
for piece in ["▁"] + [chr(c) for c in range(33, 127)]:
    tokens.append(piece)
    types.append(1)
scores = [0.0] * len(tokens)
n_vocab = len(tokens)

w = GGUFWriter(args.output, "llama")
w.add_name("tiny-random-test-model")
w.add_context_length(args.context)
w.add_embedding_length(N_EMBD)
w.add_block_count(N_LAYER)
w.add_feed_forward_length(N_FF)
w.add_head_count(N_HEAD)
w.add_head_count_kv(N_HEAD)
w.add_layer_norm_rms_eps(1e-5)
w.add_rope_dimension_count(N_EMBD // N_HEAD)
w.add_vocab_size(n_vocab)
w.add_tokenizer_model("llama")
w.add_token_list(tokens)
w.add_token_scores(scores)
w.add_token_types(types)
w.add_bos_token_id(1)
w.add_eos_token_id(2)
w.add_unk_token_id(0)
w.add_add_bos_token(False)
w.add_chat_template("{% for m in messages %}<|im_start|>{{ m['role'] }}\n{{ m['content'] }}<|im_end|>\n{% endfor %}{% if add_generation_prompt %}<|im_start|>assistant\n{% endif %}")

def mat(rows, cols):
    if args.scripted:
        return np.zeros((rows, cols), dtype=np.float32)  # attention and feed-forward contribute nothing: the next token depends only on the current one
    return (rng.standard_normal((rows, cols)) * 0.05).astype(np.float32)

if args.scripted:
    # A hand-made "bigram" model: embedding i is the one-hot vector e_i, so logit[next] = output[next][current]. Each token has ONE preferred successor.
    # Combined with llama-server's JSON grammar this yields a valid reply: {"summary":"Scripted OK.","observations":[],"recommendation":null,...}.
    ids = {t: i for i, t in enumerate(tokens)}
    nxt = {t: ids['"'] for t in tokens}
    chain = ["S", "c", "r", "i", "p", "t", "e", "d", "\u2581", "O", "K", ".", '"']
    for a, b in zip(chain, chain[1:]):
        nxt[a] = ids[b]
    for a, b in (("[", "]"), ("]", ","), (",", '"'), ('"', "S"), (":", "n"), ("n", "u"), ("u", "l")):
        nxt[a] = ids[b]
    embd = np.zeros((n_vocab, N_EMBD), dtype=np.float32)
    out = np.zeros((n_vocab, N_EMBD), dtype=np.float32)
    for t, i in ids.items():
        embd[i, i] = 1.0
        out[nxt[t], i] = 1.0
    w.add_tensor("token_embd.weight", embd)
    w.add_tensor("output_norm.weight", np.ones(N_EMBD, dtype=np.float32))
    w.add_tensor("output.weight", out)
else:
    w.add_tensor("token_embd.weight", mat(n_vocab, N_EMBD))
    w.add_tensor("output_norm.weight", np.ones(N_EMBD, dtype=np.float32))
    w.add_tensor("output.weight", mat(n_vocab, N_EMBD))
for i in range(N_LAYER):
    w.add_tensor(f"blk.{i}.attn_norm.weight", np.ones(N_EMBD, dtype=np.float32))
    for name in ("attn_q", "attn_k", "attn_v", "attn_output"):
        w.add_tensor(f"blk.{i}.{name}.weight", mat(N_EMBD, N_EMBD))
    w.add_tensor(f"blk.{i}.ffn_norm.weight", np.ones(N_EMBD, dtype=np.float32))
    w.add_tensor(f"blk.{i}.ffn_gate.weight", mat(N_FF, N_EMBD))
    w.add_tensor(f"blk.{i}.ffn_up.weight", mat(N_FF, N_EMBD))
    w.add_tensor(f"blk.{i}.ffn_down.weight", mat(N_EMBD, N_FF))

w.write_header_to_file()
w.write_kv_data_to_file()
w.write_tensors_to_file()
w.close()
print(f"wrote {args.output}: {n_vocab} tokens, {N_LAYER} layers, embedding {N_EMBD}, RANDOM or scripted weights (not a language model)")

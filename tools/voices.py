"""Makes the computer voices of a Scene, listens to every sound with speech recognition, and leaves out voices that aren't clear.

  python tools/voices.py list
  python tools/voices.py make library/scenes/<id> --voices heart,emma,george [--speed 0.9]

Needs what is already on the computer: ffmpeg, the voice server chorus-tts, and the Python package faster-whisper.
"""
import argparse
import array
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import urllib.request

SERVER = os.environ.get('CHORUS_TTS', 'http://localhost:8555')
MOST_VOICES = 10
OTHER_SPEEDS = [1.0, 0.95, 0.85]
LOUDNESS = -19  # dB while speaking

# Only Kokoro: its license, Apache 2.0, allows sharing the sounds. Voice id: (the server's name, accent)
VOICES = {name.split('_')[1]: (name, 'en-GB' if name[0] == 'b' else 'en-US') for name in [
    'af_heart', 'af_bella', 'af_sarah', 'af_alloy', 'af_aoede', 'af_jessica', 'af_river', 'af_sky', 'am_liam', 'am_puck',
    'bf_emma', 'bf_isabella', 'bf_lily', 'bm_daniel', 'bm_george']}

# ---- Comparing what was heard with what is written ----

# Beginnings of words, so that colouring and neighbourhood fit too
BRITISH = {'colour': 'color', 'neighbour': 'neighbor', 'favour': 'favor', 'flavour': 'flavor', 'honour': 'honor', 'labour': 'labor',
           'humour': 'humor', 'behaviour': 'behavior', 'centre': 'center', 'theatre': 'theater', 'metre': 'meter', 'litre': 'liter',
           'grey': 'gray', 'programme': 'program', 'travell': 'travel', 'cancell': 'cancel', 'organis': 'organiz', 'realis': 'realiz',
           'apologis': 'apologiz', 'recognis': 'recogniz', 'cheque': 'check', 'jewellery': 'jewelry', 'pyjama': 'pajama', 'tyre': 'tire',
           'licence': 'license', 'okay': 'ok'}
SHORT = {"n't": ' not', "'re": ' are', "'ll": ' will', "'ve": ' have', "'m": ' am', "'s": ' is', "'d": ' would'}
ONES = ('zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen '
        'eighteen nineteen').split()
TENS = '_ _ twenty thirty forty fifty sixty seventy eighty ninety'.split()


def in_words(number):
    if number < 20:
        return ONES[number]
    if number < 100:
        return TENS[number // 10] + (' ' + ONES[number % 10] if number % 10 else '')
    if number < 1000:
        return ONES[number // 100] + ' hundred' + (' ' + in_words(number % 100) if number % 100 else '')
    return in_words(number // 1000) + ' thousand' + (' ' + in_words(number % 1000) if number % 1000 else '')


def spoken(text):
    """The same for two spellings of the same sounds: 10 and ten, neighbour and neighbor, where's and where is."""
    text = text.lower().replace('\u2019', "'").replace("won't", 'will not').replace("can't", 'can not').replace('cannot', 'can not')
    for short, whole in SHORT.items():
        text = re.sub(re.escape(short) + r'\b', whole, text)
    text = re.sub(r'(?<=\d),(?=\d{3})', '', text)
    text = re.sub(r'\d{1,6}(?!\d)', lambda m: f' {in_words(int(m[0]))} ', text)
    for british, american in BRITISH.items():
        text = text.replace(british, american)
    return re.sub(r'[^a-z0-9]', '', text)


# ---- Deciding ----

def make_clear(sentences, voices, speed, make, hear):
    """Makes every sound, and again at other speeds if it isn't heard as written.

    make(voice, [(id, text)], speed) gives a file for each id; hear(file) gives the text.
    Returns the files that are clear, and what was heard in place of the others, both as {voice: {id: …}}.
    """
    clear, misheard = {}, {}
    for voice in voices:
        clear[voice], misheard[voice] = {}, {}
        left = dict(sentences)
        for attempt in [speed] + [s for s in OTHER_SPEEDS if s != speed]:
            for id, file in make(voice, list(left.items()), attempt).items():
                heard = hear(file)
                if spoken(heard) == spoken(sentences[id]):
                    clear[voice][id] = file
                    misheard[voice].pop(id, None)
                    del left[id]
                else:
                    misheard[voice].setdefault(id, heard.strip())
            if not left:
                break
    return clear, misheard


def unclear_sentences(misheard):
    """Sentences that several voices can't say clearly. Then the words are the problem, such as a name, and not the voices."""
    voices_with = {}
    for voice, sounds in misheard.items():
        for id in sounds:
            voices_with.setdefault(id, []).append(voice)
    return sorted(id for id, voices in voices_with.items() if len(voices) >= max(2, math.ceil(len(misheard) / 3)))


# ---- The voice server, ffmpeg and speech recognition ----

class Server:
    """The MCP server chorus-tts."""

    def __init__(self):
        self.session = None
        self.call('initialize', {'protocolVersion': '2025-03-26', 'capabilities': {}, 'clientInfo': {'name': 'voices', 'version': '1'}})
        self.call('notifications/initialized', {}, answer=False)

    def call(self, method, params, answer=True):
        body = {'jsonrpc': '2.0', 'method': method, 'params': params, **({'id': 1} if answer else {})}
        headers = {'content-type': 'application/json', 'accept': 'application/json, text/event-stream'}
        if self.session:
            headers['mcp-session-id'] = self.session
        with urllib.request.urlopen(urllib.request.Request(SERVER + '/mcp', json.dumps(body).encode(), headers), timeout=600) as response:
            self.session = response.headers.get('mcp-session-id') or self.session
            text = response.read().decode()
        if not answer:
            return None
        if not text.startswith('{'):
            text = [line[5:] for line in text.splitlines() if line.startswith('data:')][-1]
        reply = json.loads(text)
        if 'error' in reply or reply['result'].get('isError'):
            raise SystemExit(f'The voice server refused: {json.dumps(reply)[:500]}')
        return reply['result']

    def speak(self, voice, texts, speed):
        """The sounds as WAV, by id."""
        items = [{'id': id, 'text': text, 'voice': VOICES[voice][0], 'model': 'kokoro', 'language': 'en', 'speed': speed} for id, text in texts]
        result = self.call('tools/call', {'name': 'batch_text_to_speech', 'arguments': {'items': items, 'format': 'wav'}})
        sounds = {}
        for item in json.loads(result['content'][0]['text']):
            if not item.get('ok'):
                raise SystemExit(f'The voice server could not make {voice}/{item["id"]}: {item}')
            with urllib.request.urlopen(item['url'], timeout=60) as response:
                sounds[item['id']] = response.read()
        return sounds


def loudness(samples):
    """In dB, only while somebody is speaking."""
    size = 480
    energy = [sum(s * s for s in samples[i:i + size]) / size for i in range(0, len(samples) - size + 1, size)]
    speaking = [e for e in energy if e > max(energy) / 1000]
    return 10 * math.log10(sum(speaking) / len(speaking) / 32768 ** 2)


def encode(wav, target):
    """M4A as the library wants it, always with the same loudness."""
    ffmpeg = ['ffmpeg', '-loglevel', 'error', '-y', '-i']
    pcm = subprocess.run([*ffmpeg, wav, '-ac', '1', '-ar', '24000', '-f', 's16le', '-'], check=True, capture_output=True).stdout
    gain = LOUDNESS - loudness(array.array('h', pcm))
    subprocess.run([*ffmpeg, wav, '-af', f'volume={gain:.2f}dB,aresample=44100,alimiter=limit=0.7:level=0', '-ac', '1', '-c:a', 'aac', '-b:a', '64k',
                    '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact', target], check=True)


def listener():
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        raise SystemExit('The Python package faster-whisper is missing. Use the Python that has it; this repository installs nothing.')
    model = WhisperModel('small.en', device='cpu', compute_type='int8')
    return lambda file: ''.join(part.text for part in model.transcribe(file, language='en', beam_size=5)[0])


# ---- Commands ----

def make(folder, voices, speed):
    path = os.path.join(folder, 'package.json')
    with open(path, encoding='utf-8') as file:
        package = json.load(file)
    sentences = {s['id']: s['text'] for part in package['parts'] for s in part['sentences']}
    others = [v for v in package.get('voices', []) if v['id'] not in VOICES]  # recorded from people
    if len(others) + len(voices) > MOST_VOICES:
        raise SystemExit(f'A package has at most {MOST_VOICES} voices')
    hear, server = listener(), Server()

    with tempfile.TemporaryDirectory() as work:
        def make_files(voice, texts, at):
            files = {}
            for id, wav in server.speak(voice, texts, at).items():
                name = os.path.join(work, f'{voice}-{id}-{at}')
                with open(name + '.wav', 'wb') as file:
                    file.write(wav)
                encode(name + '.wav', name + '.m4a')
                files[id] = name + '.m4a'
            print(f'{voice}: {len(files)} sounds at speed {at}', flush=True)
            return files

        clear, misheard = make_clear(sentences, voices, speed, make_files, hear)
        for voice, sounds in misheard.items():
            for id, heard in sounds.items():
                print(f'Not clear: {voice}/{id}: "{sentences[id]}" was heard as "{heard}"')
        unclear = unclear_sentences(misheard)
        if unclear:
            print(f'\nNothing was written. Several voices have the same problem, so write these Sentences in other words: {", ".join(unclear)}')
            return 1
        kept = [voice for voice in voices if not misheard[voice]]
        if not kept:
            print('\nNothing was written, because no voice is clear. Choose other voices')
            return 1

        for voice in VOICES:
            shutil.rmtree(os.path.join(folder, 'voices', voice), ignore_errors=True)
        for voice in kept:
            os.makedirs(os.path.join(folder, 'voices', voice))
            for id, file in clear[voice].items():
                shutil.copyfile(file, os.path.join(folder, 'voices', voice, id + '.m4a'))

    package['voices'] = others + [{'id': v, 'name': v.capitalize(), 'accent': VOICES[v][1], 'sound': 'm4a'} for v in kept]
    with open(path, 'w', encoding='utf-8', newline='\n') as file:
        file.write(json.dumps(package, ensure_ascii=False, indent=2) + '\n')
    size = sum(os.path.getsize(os.path.join(folder, 'voices', v, id + '.m4a')) for v in kept for id in sentences)
    print(f'\nKept {len(kept)} voices, {size / 1e6:.1f} MB: {", ".join(kept)}')
    left_out = [voice for voice in voices if misheard[voice]]
    if left_out:
        print(f'Left out, because not every Sentence is clear: {", ".join(left_out)}')
    return 0


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('list', help='the voices to choose from')
    maker = commands.add_parser('make', help='makes and checks all sounds of a Scene')
    maker.add_argument('folder')
    maker.add_argument('--voices', required=True, help='ids from "list" with commas. The first is selected when the user starts')
    maker.add_argument('--speed', type=float, default=1.0, help='0.9 is good for beginners')
    given = parser.parse_args()
    if given.command == 'list':
        for id, (name, accent) in VOICES.items():
            print(f'{id:10} {"American" if accent == "en-US" else "British":10} {"female" if name[1] == "f" else "male":8} {name}')
        return 0
    voices = list(dict.fromkeys(given.voices.split(',')))
    unknown = [voice for voice in voices if voice not in VOICES]
    if unknown:
        raise SystemExit(f'Unknown voices: {", ".join(unknown)}. See: python tools/voices.py list')
    return make(given.folder, voices, given.speed)


if __name__ == '__main__':
    sys.exit(main())

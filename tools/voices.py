"""Makes the computer voices of Scenes, listens to every sound with speech recognition, and leaves out voices that aren't clear.

  python tools/voices.py list                                  the voices in library/voices.json
  python tools/voices.py add kokoro af_sky                     adds a voice of the server, with its preview
  python tools/voices.py add piper en_GB-cori-high --name Cori --license "…" --source https://…
  python tools/voices.py make library/scenes/<id> --voices kokoro-af-heart,kokoro-bf-emma [--speed 0.9]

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

LIBRARY = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'library')
# The same words for every voice, with a question, a number and a longer Sentence, so that people can compare them
PREVIEW = {'preview': "Hello! This is how I sound. Shall we practice together? Listen to each sentence first, take a breath, and then say it. It only takes ten minutes a day."}
# Models whose license allows sharing the sounds of all their voices. For others, find out the license of the single voice
LICENSES = {'kokoro': ('Apache-2.0', 'https://huggingface.co/hexgrad/Kokoro-82M')}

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
        items = [{'id': id, 'text': text, 'voice': voice['voice'], 'model': voice['model'], 'language': 'en', 'speed': speed} for id, text in texts]
        result = self.call('tools/call', {'name': 'batch_text_to_speech', 'arguments': {'items': items, 'format': 'wav'}})
        sounds = {}
        for item in json.loads(result['content'][0]['text']):
            if not item.get('ok'):
                raise SystemExit(f'The voice server could not make {voice["id"]}/{item["id"]}: {item}')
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

def read_json(path):
    with open(path, encoding='utf-8') as file:
        return json.load(file)


def write_json(path, value):
    with open(path, 'w', encoding='utf-8', newline='\n') as file:
        file.write(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def known_voices():
    return {voice['id']: voice for voice in read_json(os.path.join(LIBRARY, 'voices.json'))['voices']}


def id_of(model, voice):
    """Says the model and kind, so that cori-high and cori-medium stay apart."""
    return re.sub('[^a-z0-9]+', '-', f'{model}-{voice}'.lower())


def maker_of_files(server, voices, work):
    """Makes the sounds of a voice as M4A files in [work]."""
    def make_files(id, texts, speed):
        files = {}
        for sentence, wav in server.speak(voices[id], texts, speed).items():
            name = os.path.join(work, f'{id}-{sentence}-{speed}')
            with open(name + '.wav', 'wb') as file:
                file.write(wav)
            encode(name + '.wav', name + '.m4a')
            files[sentence] = name + '.m4a'
        print(f'{id}: {len(files)} sounds at speed {speed}', flush=True)
        return files
    return make_files


def tell_unclear(misheard, texts):
    for voice, sounds in misheard.items():
        for id, heard in sounds.items():
            print(f'Not clear: {voice}/{id}: "{texts[id]}" was heard as "{heard}"')


def add(model, own, name, gender, accent, license, source):
    id, voices = id_of(model, own), known_voices()
    if id in voices:
        raise SystemExit(f'{id} is already in voices.json')
    if model in LICENSES:
        license, source = license or LICENSES[model][0], source or LICENSES[model][1]
    if not license or not source:
        raise SystemExit(f'Give --license and --source: the sounds are published, so the license of "{own}" must allow sharing them, also commercially')
    with urllib.request.urlopen(SERVER + '/v1/audio/voices', timeout=60) as response:
        found = [v for v in json.load(response)['data'] if v['engine'] == model and v['id'] == own]
    if not found:
        raise SystemExit(f'The voice server has no voice "{own}" of {model}')
    gender, accent = gender or found[0].get('gender'), accent or found[0].get('language')
    if gender not in ('female', 'male') or not re.fullmatch('[a-z]{2}-[A-Z]{2}', accent or ''):
        raise SystemExit(f'The voice server does not know enough about "{own}". Give --gender female or male, and --accent such as en-GB')
    name = name or own.split('_')[-1].capitalize()
    if any((v['name'], v['accent']) == (name, accent) for v in voices.values()):
        raise SystemExit(f'There is already a voice "{name}" with the accent {accent}, and users don\'t see the model. Give another --name')
    voice = {'id': id, 'name': name, 'accent': accent, 'gender': gender, 'model': model, 'voice': own, 'license': license, 'source': source}
    if not make_previews({id: voice}):
        return 1
    write_json(os.path.join(LIBRARY, 'voices.json'), {'voices': [*voices.values(), voice]})
    print(f'Added {id}: {name}, {accent}, {gender}, {license}')
    return 0


def make_previews(voices):
    """One for each voice. False if one of them isn't clear."""
    with tempfile.TemporaryDirectory() as work:
        clear, misheard = make_clear(PREVIEW, list(voices), 1.0, maker_of_files(Server(), voices, work), listener())
        tell_unclear(misheard, PREVIEW)
        os.makedirs(os.path.join(LIBRARY, 'voices'), exist_ok=True)
        for id, files in clear.items():
            if files:
                shutil.copyfile(files['preview'], os.path.join(LIBRARY, 'voices', id + '.m4a'))
    return not any(misheard.values())


def make(folder, chosen, speed):
    path = os.path.join(folder, 'package.json')
    package, known = read_json(path), known_voices()
    sentences = {s['id']: s['text'] for part in package['parts'] for s in part['sentences']}
    others = [v for v in package.get('voices', []) if v['id'] not in known]  # recorded from people
    if len(others) + len(chosen) > MOST_VOICES:
        raise SystemExit(f'A Scene has at most {MOST_VOICES} voices')

    with tempfile.TemporaryDirectory() as work:
        clear, misheard = make_clear(sentences, chosen, speed, maker_of_files(Server(), known, work), listener())
        tell_unclear(misheard, sentences)
        unclear = unclear_sentences(misheard)
        if unclear:
            print(f'\nNothing was written. Several voices have the same problem, so write these Sentences in other words: {", ".join(unclear)}')
            return 1
        kept = [voice for voice in chosen if not misheard[voice]]
        if not kept:
            print('\nNothing was written, because no voice is clear. Choose other voices')
            return 1
        for voice in known:
            shutil.rmtree(os.path.join(folder, 'voices', voice), ignore_errors=True)
        for voice in kept:
            os.makedirs(os.path.join(folder, 'voices', voice))
            for id, file in clear[voice].items():
                shutil.copyfile(file, os.path.join(folder, 'voices', voice, id + '.m4a'))

    package['voices'] = others + [{**{key: known[v][key] for key in ('id', 'name', 'accent', 'gender')}, 'sound': 'm4a'} for v in kept]
    write_json(path, package)
    print('\nKept:')
    for voice in kept:
        size = sum(os.path.getsize(os.path.join(folder, 'voices', voice, id + '.m4a')) for id in sentences)
        print(f'  {voice}: {size / 1e6:.1f} MB')
    left_out = [voice for voice in chosen if misheard[voice]]
    if left_out:
        print(f'Left out, because not every Sentence is clear: {", ".join(left_out)}')
    return 0


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('list', help='the voices to choose from')
    commands.add_parser('previews', help='makes the previews that are missing')
    adder = commands.add_parser('add', help='adds a voice of the server to voices.json and makes its preview')
    adder.add_argument('model', help='such as kokoro')
    adder.add_argument('voice', help="the model's own name for the voice, such as af_sky")
    for option in ('name', 'gender', 'accent', 'license', 'source'):
        adder.add_argument('--' + option)
    maker = commands.add_parser('make', help='makes and checks all sounds of a Scene')
    maker.add_argument('folder')
    maker.add_argument('--voices', required=True, help='ids from "list" with commas. The first is offered first')
    maker.add_argument('--speed', type=float, default=1.0, help='0.9 is good for beginners')
    given = parser.parse_args()
    known = known_voices()
    if given.command == 'list':
        for voice in known.values():
            print(f'{voice["id"]:28} {voice["name"]:12} {voice["accent"]:7} {voice["gender"]:7} {voice["license"]}')
        return 0
    if given.command == 'previews':
        missing = {id: voice for id, voice in known.items() if not os.path.exists(os.path.join(LIBRARY, 'voices', id + '.m4a'))}
        return 0 if not missing or make_previews(missing) else 1
    if given.command == 'add':
        return add(given.model, given.voice, given.name, given.gender, given.accent, given.license, given.source)
    chosen = list(dict.fromkeys(given.voices.split(',')))
    unknown = [voice for voice in chosen if voice not in known]
    if unknown:
        raise SystemExit(f'Not in voices.json: {", ".join(unknown)}. See "list", or add them with "add"')
    return make(given.folder, chosen, given.speed)


if __name__ == '__main__':
    sys.exit(main())

"""Makes the computer voices of Scenes, listens to every sound with speech recognition, and leaves out voices that aren't clear.

  python tools/voices.py list                                  the voices in library/voices.json
  python tools/voices.py add kokoro af_sky                     adds a voice of the server, with its preview
  python tools/voices.py add piper en_GB-cori-high --name Cori --license "…" --source https://…
  python tools/voices.py make library/scenes/<id> --voices kokoro-af-heart,kokoro-bf-emma [--speed 0.9]

Needs what is already on the computer: ffmpeg, the voice server chorus-tts, and the Python package faster-whisper.
"""
import argparse
import array
import hashlib
import json
import math
import os
import re
import subprocess
import sys
import urllib.request

SERVER = os.environ.get('CHORUS_TTS', 'http://localhost:8555')
MOST_VOICES = 30
OTHER_SPEEDS = [1.0, 0.95, 0.85, 0.9, 1.05, 0.8]
LOUDNESS = -19  # dB while speaking
RATE = 24000  # samples in a second
BITS = '32k'
PAUSE = 500  # milliseconds between two Sentences

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..')
LIBRARY = os.path.join(ROOT, 'library')
# Every sound that was made and what was heard, so that a second run only does what is new. It can be deleted at any time
CACHE = os.path.join(ROOT, 'build', 'voices')
# The same words for every voice, with a question, a number and a longer Sentence, so that people can compare them
# Spoken in one go; the line breaks make the model wait a little between Sentences
PREVIEW = {'preview': 'Hello! This is how I sound.\nShall we practice together?\nListen to each sentence first, take a breath, and then say it.\n'
                      'It only takes ten minutes a day.'}
# Models whose license allows sharing the sounds of all their voices. For others, find out the license of the single voice
LICENSES = {'kokoro': ('Apache-2.0', 'https://huggingface.co/hexgrad/Kokoro-82M')}

# ---- Comparing what was heard with what is written ----

# Beginnings of words, so that colouring and neighbourhood fit too
BRITISH = {'colour': 'color', 'neighbour': 'neighbor', 'favour': 'favor', 'flavour': 'flavor', 'honour': 'honor', 'labour': 'labor',
           'humour': 'humor', 'behaviour': 'behavior', 'centre': 'center', 'theatre': 'theater', 'metre': 'meter', 'litre': 'liter',
           'grey': 'gray', 'programme': 'program', 'travell': 'travel', 'cancell': 'cancel', 'organis': 'organiz', 'realis': 'realiz',
           'apologis': 'apologiz', 'recognis': 'recogniz', 'symbolis': 'symboliz', 'cheque': 'check', 'jewellery': 'jewelry', 'pyjama': 'pajama', 'tyre': 'tire',
           'licence': 'license', 'okay': 'ok'}
# Words that sound exactly the same, so listening can't tell them apart
SAME_SOUND = {'too': 'two', 'hear': 'here'}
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
    for word, same in SAME_SOUND.items():
        text = re.sub(rf'\b{word}\b', same, text)
    for british, american in BRITISH.items():
        text = text.replace(british, american)
    return re.sub(r'[^a-z0-9]', '', text)


# ---- Deciding ----

def make_clear(sentences, voices, speed, make, hear):
    """Makes every sound, and again at other speeds if it isn't heard as written.

    make(voice, [(id, text)], speed) gives a sound for each id; hear(sound, text) gives what was heard.
    Returns the sounds that are clear, and what was heard in place of the others, both as {voice: {id: …}}.
    """
    clear, misheard = {}, {}
    for voice in voices:
        clear[voice], misheard[voice] = {}, {}
        left = dict(sentences)
        for attempt in [speed] + [s for s in OTHER_SPEEDS if s != speed]:
            for id, sound in make(voice, list(left.items()), attempt).items():
                heard = hear(sound, sentences[id])
                if spoken(heard) == spoken(sentences[id]):
                    clear[voice][id] = sound
                    misheard[voice].pop(id, None)
                    del left[id]
                else:
                    misheard[voice].setdefault(id, heard.strip())
            if not left:
                break
    return clear, misheard


def misheard_in(sounds, sentences, hear):
    """What was heard in place of a Sentence in finished [sounds], as {id: …}. None of them is made again."""
    heard = {id: hear(sound, sentences[id]) for id, sound in sounds.items()}
    return {id: text.strip() for id, text in heard.items() if spoken(text) != spoken(sentences[id])}


def join(sounds):
    """One sound with all [sounds], and the times of each in milliseconds."""
    whole, times, silence = bytearray(), {}, bytes(2 * RATE * PAUSE // 1000)
    for id, sound in sounds.items():
        start = len(whole)
        whole += sound
        times[id] = [milliseconds(start), milliseconds(len(whole))]
        whole += silence
    return bytes(whole), times


def milliseconds(size):
    return size // 2 * 1000 // RATE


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


def ffmpeg(*args, given=None):
    return subprocess.run(['ffmpeg', '-loglevel', 'error', '-y', *args], input=given, check=True, capture_output=True).stdout


PCM = ['-f', 's16le', '-ac', '1', '-ar', str(RATE)]


def leveled(wav):
    """The samples of a WAV file, always with the same loudness."""
    samples = ffmpeg('-i', 'pipe:', *PCM, '-', given=wav)
    gain = LOUDNESS - loudness(array.array('h', samples))
    return ffmpeg(*PCM, '-i', 'pipe:', '-af', f'volume={gain:.2f}dB,alimiter=limit=0.7:level=0', *PCM, '-', given=samples)


def encode(samples, target):
    """M4A as the library wants it."""
    ffmpeg(*PCM, '-i', 'pipe:', '-c:a', 'aac', '-b:a', BITS, '-map_metadata', '-1', '-fflags', '+bitexact', '-flags:a', '+bitexact',
           '-movflags', '+faststart', target, given=samples)


def as_published(samples):
    """How [samples] sound after they were packed, because small words can get lost there."""
    def pack():
        file = os.path.join(CACHE, f'packed-{os.getpid()}.m4a')
        encode(samples, file)
        return ffmpeg('-i', file, *PCM, '-')
    os.makedirs(CACHE, exist_ok=True)
    return remembered(['packed', BITS, hashlib.sha256(samples).hexdigest()], pack)


def cut(file, times):
    """The sound of each Sentence in a finished file."""
    samples = ffmpeg('-i', file, *PCM, '-')
    return {id: samples[start * RATE // 1000 * 2:end * RATE // 1000 * 2] for id, (start, end) in times.items()}


def listener():
    try:
        import numpy
        from faster_whisper import WhisperModel
    except ImportError:
        raise SystemExit('The Python package faster-whisper is missing. Use the Python that has it; this repository installs nothing.')
    device = os.environ.get('LISTEN_ON', 'cpu')
    models = {}

    def model(name):
        if name not in models:
            try:
                # only the small one is loaded from the internet if it's missing
                models[name] = WhisperModel(name, device=device, compute_type='int8' if device == 'cpu' else 'int8_float16', local_files_only=name != 'small.en')
            except (OSError, ValueError):
                if name == 'small.en':
                    raise
                models[name] = None
        return models[name]

    def heard_by(name, samples):
        def listen():
            if not model(name):
                return None
            wave = numpy.frombuffer(ffmpeg(*PCM, '-i', 'pipe:', '-f', 's16le', '-ar', '16000', '-', given=samples), numpy.int16)
            parts = model(name).transcribe(wave.astype(numpy.float32) / 32768, language='en', beam_size=5)[0]
            return ''.join(part.text for part in parts).encode()
        key = hashlib.sha256(samples).hexdigest()
        text = remembered(['heard', key] if name == 'small.en' else ['heard', name, key], listen)
        return text.decode() if text is not None else ''

    def hear(samples, text):
        """What the small model hears. If that isn't [text], a better one is asked too, because the small one doesn't know rare words."""
        first = heard_by('small.en', samples)
        if spoken(first) == spoken(text):
            return first
        second = heard_by('medium.en', samples)
        return second if spoken(second) == spoken(text) else first
    return hear


def remembered(key, make):
    """What [make] gives, or gave in an earlier run for the same [key]."""
    path = os.path.join(CACHE, hashlib.sha256(json.dumps(key).encode()).hexdigest()[:32])
    if os.path.exists(path):
        with open(path, 'rb') as file:
            return file.read()
    value = make()
    if value is not None:
        os.makedirs(CACHE, exist_ok=True)
        with open(path + '.new', 'wb') as file:
            file.write(value)
        os.replace(path + '.new', path)
    return value


# ---- Commands ----

def read_json(path):
    with open(path, encoding='utf-8') as file:
        return json.load(file)


def write_json(path, value):
    with open(path, 'w', encoding='utf-8', newline='\n') as file:
        file.write(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def write_times(path, times):
    with open(path, 'w', encoding='utf-8', newline='\n') as file:
        file.write('{\n' + ',\n'.join(f'  "{id}": [{start}, {end}]' for id, (start, end) in times.items()) + '\n}\n')


def known_voices():
    return {voice['id']: voice for voice in read_json(os.path.join(LIBRARY, 'voices.json'))['voices']}


def id_of(model, voice):
    """Says the model and kind, so that cori-high and cori-medium stay apart."""
    return re.sub('[^a-z0-9]+', '-', f'{model}-{voice}'.lower())


def maker_of_sounds(server, voices):
    def make_sounds(id, texts, speed):
        voice = voices[id]
        def key(text):
            return ['sound', voice['model'], voice['voice'], text, speed]
        missing = [(sentence, text) for sentence, text in texts if remembered(key(text), lambda: None) is None]
        new = server.speak(voice, missing, speed) if missing else {}
        print(f'{id}: {len(texts)} sounds at speed {speed}', flush=True)
        return {sentence: remembered(key(text), lambda: leveled(new[sentence])) for sentence, text in texts}
    return make_sounds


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
    hear = listener()
    clear, misheard = make_clear(PREVIEW, list(voices), 1.0, maker_of_sounds(Server(), voices), lambda sound, text: hear(as_published(sound), text))
    tell_unclear(misheard, PREVIEW)
    os.makedirs(os.path.join(LIBRARY, 'voices'), exist_ok=True)
    for id, sounds in clear.items():
        if sounds:
            encode(sounds['preview'], os.path.join(LIBRARY, 'voices', id + '.m4a'))
    return not any(misheard.values())


def make(folder, chosen, speed):
    path = os.path.join(folder, 'package.json')
    package, known = read_json(path), known_voices()
    sentences = {s['id']: s['text'] for part in package['parts'] for s in part['sentences']}
    others = [v for v in package.get('voices', []) if v['id'] not in known]  # recorded from people
    if len(others) + len(chosen) > MOST_VOICES:
        raise SystemExit(f'A Scene has at most {MOST_VOICES} voices')

    def file_of(voice, end):
        return os.path.join(folder, 'voices', f'{voice}.{end}')
    hear = listener()

    def problems_in(voice):
        """Listens to each Sentence where the finished file has it, so wrong times are found too. None if the file isn't complete."""
        if not os.path.exists(file_of(voice, 'm4a')) or not os.path.exists(file_of(voice, 'json')):
            return None
        times = read_json(file_of(voice, 'json'))
        return misheard_in(cut(file_of(voice, 'm4a'), times), sentences, hear) if list(times) == list(sentences) else None

    # a voice that is right stays as it is, because a changed one would need a new version of the Scene
    right = [voice for voice in chosen if problems_in(voice) == {}]
    new = [voice for voice in chosen if voice not in right]
    clear, misheard = make_clear(sentences, new, speed, maker_of_sounds(Server(), known), lambda sound, text: hear(as_published(sound), text)) if new else ({}, {})
    tell_unclear(misheard, sentences)
    unclear = unclear_sentences({**{voice: {} for voice in right}, **misheard})
    if unclear:
        print(f'\nNothing was written. Several voices have the same problem, so write these Sentences in other words: {", ".join(unclear)}')
        print('If the words must stay and what was heard sounds the same, add the two words to SAME_SOUND in this script')
        return 1
    os.makedirs(os.path.join(folder, 'voices'), exist_ok=True)
    for voice in new:
        if misheard[voice]:
            continue
        whole, times = join({id: clear[voice][id] for id in sentences})
        encode(whole, file_of(voice, 'm4a'))
        write_times(file_of(voice, 'json'), times)
        misheard[voice] = problems_in(voice)
        tell_unclear({voice: misheard[voice]}, sentences)
    kept = [voice for voice in chosen if voice in right or not misheard[voice]]
    for voice in known:
        if voice not in kept:
            for end in ('m4a', 'json'):
                if os.path.exists(file_of(voice, end)):
                    os.remove(file_of(voice, end))
    if not kept:
        print('\nNo voice is clear. Choose other voices')
        return 1

    package['voices'] = others + [{**{key: known[v][key] for key in ('id', 'name', 'accent', 'gender')}, 'sound': 'm4a'} for v in kept]
    write_json(path, package)
    print('\nKept:')
    for voice in kept:
        print(f'  {voice}: {os.path.getsize(file_of(voice, "m4a")) / 1e6:.2f} MB')
    left_out = [voice for voice in chosen if voice not in kept]
    if left_out:
        print(f'Left out, because not every Sentence is clear: {", ".join(left_out)}')
    return 0


def main():
    sys.stdout.reconfigure(encoding='utf-8')
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--library', default=LIBRARY, help='the folder with voices.json, normally library')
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
    maker.add_argument('--voices', required=True, help='ids from "list" with commas, or "all". The first is offered first. Clear sounds that are there already stay')
    maker.add_argument('--speed', type=float, default=1.0, help='0.9 is good for beginners')
    given = parser.parse_args()
    globals()['LIBRARY'] = given.library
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
    chosen = list(known) if given.voices == 'all' else list(dict.fromkeys(given.voices.split(',')))
    unknown = [voice for voice in chosen if voice not in known]
    if unknown:
        raise SystemExit(f'Not in voices.json: {", ".join(unknown)}. See "list", or add them with "add"')
    return make(given.folder, chosen, given.speed)


if __name__ == '__main__':
    sys.exit(main())

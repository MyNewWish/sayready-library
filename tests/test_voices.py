"""Which voices and Sentences are clear. Run with: python -m unittest discover tests"""
import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), '..', 'tools'))
from voices import OTHER_SPEEDS, join, make_clear, misheard_in, spoken, unclear_sentences  # noqa: E402

SENTENCES = {'s1': 'Turn left at the next street.', 's2': 'It takes ten minutes.', 's3': 'Where is it?'}


def try_out(voices, mistakes, **more):
    """[mistakes] is {(voice, id): speeds at which it's misheard}. Returns the clear sounds, the misheard ones, and all that was made."""
    made = []

    def make(voice, texts, speed):
        made.extend((voice, id, speed) for id, _ in texts)
        return {id: (voice, id, speed) for id, _ in texts}

    def hear(file, text):
        voice, id, speed = file
        return 'Something else.' if speed in mistakes.get((voice, id), []) else SENTENCES[id]

    clear, misheard = make_clear(SENTENCES, voices, 0.9, make, hear, **more)
    return clear, misheard, made


class Spoken(unittest.TestCase):
    def test_other_spellings_are_the_same(self):
        for a, b in [('It takes ten minutes.', 'It takes 10 minutes'), ('Our neighbors', 'our neighbours'), ('city center', 'city centre'), ('without coloring', 'without colouring'), ('Symbolizing an end', 'symbolising an end'),
                     ("Where is the station?", "Where's the station"), ("I can't go.", 'I cannot go'), ('Twenty-five dollars', '25 dollars'),
                     ('One thousand two hundred', '1,200'), ('Here the people rule.', 'Hear the people rule.'), ('two fine hospitals', 'too fine hospitals')]:
            self.assertEqual(spoken(a), spoken(b))

    def test_other_words_are_not(self):
        for a, b in [('Where are my socks?', 'Wear my socks.'), ('at the next street', 'to the next street'), ('dinner', 'dinners'), ('I go', 'I get'),
                     ('ten', '11'), ('Here the people rule.', 'Hear the papal rules.')]:
            self.assertNotEqual(spoken(a), spoken(b))


class Deciding(unittest.TestCase):
    def test_only_an_unclear_sound_is_made_again(self):
        clear, misheard, made = try_out(['heart'], {('heart', 's1'): [0.9]})
        self.assertEqual(misheard, {'heart': {}})
        self.assertEqual(clear['heart'], {'s1': ('heart', 's1', 1.0), 's2': ('heart', 's2', 0.9), 's3': ('heart', 's3', 0.9)})
        self.assertEqual(len(made), 4)

    def test_a_finished_sound_that_is_misheard_is_named(self):
        heard = {'a': 'turn left at the next street', 'b': 'It takes 10 minutes', 'c': 'Wear is it'}
        self.assertEqual(misheard_in({'s1': 'a', 's2': 'b', 's3': 'c'}, SENTENCES, lambda sound, text: heard[sound]), {'s3': 'Wear is it'})

    def test_a_voice_that_stays_unclear_is_known(self):
        _, misheard, _ = try_out(['heart', 'puck', 'emma', 'lily'], {('puck', 's1'): [0.9, *OTHER_SPEEDS]})
        self.assertEqual(misheard, {'heart': {}, 'puck': {'s1': 'Something else.'}, 'emma': {}, 'lily': {}})
        self.assertEqual(unclear_sentences(misheard), [])

    def test_a_sentence_that_a_third_of_the_voices_cannot_say_is_the_problem(self):
        self.assertEqual(unclear_sentences({'a': {'s8': ''}, 'b': {'s8': ''}, 'c': {}, 'd': {}, 'e': {}, 'f': {}}), ['s8'])
        self.assertEqual(unclear_sentences({'a': {'s8': ''}, 'b': {'s8': ''}, 'c': {}, 'd': {}, 'e': {}, 'f': {}, 'g': {}}), [])
        self.assertEqual(unclear_sentences({'a': {'s8': ''}}), [])


class Joining(unittest.TestCase):
    def test_the_times_lead_back_to_each_sound(self):
        first, second = b'\x01\x00' * 24000, b'\x02\x00' * 12000  # 1 second and half a second
        whole, times = join({'s1': first, 's2': second})
        self.assertEqual(times, {'s1': [0, 1000], 's2': [1500, 2000]})
        self.assertEqual(whole[:48000], first)
        self.assertEqual(whole[72000:96000], second)


if __name__ == '__main__':
    unittest.main()

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { matchVoiceCommand } from '../../agent/adapters/speech-adapter.js';
import {
  MUSIC_CHOICES,
  MusicChoice,
  matchMusicScreenVoice,
  matchMusicVoice,
  moveMusicFocus,
  musicChoiceIndex,
} from '../../agent/lib/music-catalog.js';

const connectInk = readFileSync(
  new URL('../../agent/pages/connect/index.ink', import.meta.url),
  'utf8',
);

function inkSection(source, startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0, `missing ${startMarker}`);
  assert.ok(end > start, `missing ${endMarker} after ${startMarker}`);
  return source.slice(start, end);
}

describe('music selection focus', () => {
  it('starts on the stored choice index', () => {
    assert.equal(musicChoiceIndex('ocean'), 0);
    assert.equal(musicChoiceIndex('rain'), 1);
    assert.equal(musicChoiceIndex('piano'), 2);
    assert.equal(musicChoiceIndex('none'), 3);
    assert.equal(MUSIC_CHOICES.length, 4);
  });

  it('moves temple swipe focus among the four options and wraps', () => {
    assert.equal(moveMusicFocus(0, 1), 1);
    assert.equal(moveMusicFocus(1, 1), 2);
    assert.equal(moveMusicFocus(2, 1), 3);
    assert.equal(moveMusicFocus(3, 1), 0);
    assert.equal(moveMusicFocus(3, -1), 2);
    assert.equal(moveMusicFocus(0, -1), 3);
    assert.equal(moveMusicFocus(3, 0), 3);
  });
});

describe('music selection markup', () => {
  it('keeps music buttons on the music screen only', () => {
    const protocol = inkSection(
      connectInk,
      'class="protocol-band"',
      'class="rounds-band"',
    );
    const rounds = inkSection(
      connectInk,
      'class="rounds-band"',
      'class="music-band"',
    );
    const music = inkSection(
      connectInk,
      'class="music-band"',
      'class="flex-gap"',
    );
    assert.doesNotMatch(protocol, /music-chip|_selectMusicChip|music-row/);
    assert.doesNotMatch(rounds, /music-chip|_selectMusicChip|music-row/);
    assert.match(music, /music-option/);
    assert.match(music, /_selectMusicScreenChip/);
    assert.doesNotMatch(connectInk, /music-chip/);
    assert.doesNotMatch(connectInk, /_selectMusicChip/);
  });

  it('highlights only the focused music option', () => {
    assert.match(connectInk, /musicFocusIdx === index \? 'music-option-focus'/);
    assert.doesNotMatch(connectInk, /music-option-active/);
    assert.doesNotMatch(
      connectInk,
      /musicChoice === item\.id \? 'music-option/,
    );
  });
});

describe('music screen voice', () => {
  it('matches bare drone, rain, piano, and none', () => {
    assert.equal(matchMusicScreenVoice('drone'), 'music-screen:ocean');
    assert.equal(matchMusicScreenVoice('ocean'), 'music-screen:ocean');
    assert.equal(matchMusicScreenVoice('Rain'), 'music-screen:rain');
    assert.equal(matchMusicScreenVoice('please piano'), 'music-screen:piano');
    assert.equal(matchMusicScreenVoice('none'), 'music-screen:none');
    assert.equal(matchVoiceCommand('drone'), 'music-screen:ocean');
    assert.equal(matchVoiceCommand('ocean'), 'music-screen:ocean');
    assert.equal(matchVoiceCommand('rain'), 'music-screen:rain');
    assert.equal(matchVoiceCommand('piano'), 'music-screen:piano');
    assert.equal(matchVoiceCommand('none'), 'music-screen:none');
  });

  it('keeps prefixed catalog phrases on the existing matcher', () => {
    assert.equal(matchMusicVoice('music drone'), 'music:ocean');
    assert.equal(matchMusicVoice('music ocean'), 'music:ocean');
    assert.equal(matchVoiceCommand('music drone'), 'music:ocean');
    assert.equal(matchVoiceCommand('music ocean'), 'music:ocean');
    assert.equal(matchVoiceCommand('music rain'), 'music:rain');
    assert.equal(matchVoiceCommand('music piano'), 'music:piano');
    assert.equal(matchVoiceCommand('music off'), 'music:none');
    assert.equal(matchMusicScreenVoice('skip'), null);
  });

  it('does not steal existing tap and voice fallbacks', () => {
    assert.equal(matchVoiceCommand('skip'), 'skip');
    assert.equal(matchVoiceCommand('stop'), 'stop');
    assert.equal(matchVoiceCommand('slower'), 'slower');
    assert.equal(matchVoiceCommand('faster'), 'faster');
    assert.equal(matchVoiceCommand('next'), 'next');
    assert.equal(matchVoiceCommand('begin'), 'begin');
    assert.equal(matchVoiceCommand('exit'), 'exit');
    assert.equal(matchVoiceCommand('pair sensor'), 'pair');
    assert.equal(matchVoiceCommand('demo'), 'demo');
    assert.equal(MusicChoice.NONE, 'none');
  });
});

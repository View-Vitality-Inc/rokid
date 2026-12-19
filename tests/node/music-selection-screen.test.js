import assert from 'node:assert/strict';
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

describe('music selection focus', () => {
  it('starts on the stored choice index', () => {
    assert.equal(musicChoiceIndex('ocean'), 0);
    assert.equal(musicChoiceIndex('rain'), 1);
    assert.equal(musicChoiceIndex('piano'), 2);
    assert.equal(musicChoiceIndex('none'), 3);
    assert.equal(MUSIC_CHOICES.length, 4);
  });

  it('moves temple swipe focus among the four options and clamps', () => {
    assert.equal(moveMusicFocus(0, 1), 1);
    assert.equal(moveMusicFocus(1, 1), 2);
    assert.equal(moveMusicFocus(2, 1), 3);
    assert.equal(moveMusicFocus(3, 1), 3);
    assert.equal(moveMusicFocus(3, -1), 2);
    assert.equal(moveMusicFocus(0, -1), 0);
  });
});

describe('music screen voice', () => {
  it('matches bare ocean, rain, piano, and none', () => {
    assert.equal(matchMusicScreenVoice('ocean'), 'music-screen:ocean');
    assert.equal(matchMusicScreenVoice('Rain'), 'music-screen:rain');
    assert.equal(matchMusicScreenVoice('please piano'), 'music-screen:piano');
    assert.equal(matchMusicScreenVoice('none'), 'music-screen:none');
    assert.equal(matchVoiceCommand('ocean'), 'music-screen:ocean');
    assert.equal(matchVoiceCommand('rain'), 'music-screen:rain');
    assert.equal(matchVoiceCommand('piano'), 'music-screen:piano');
    assert.equal(matchVoiceCommand('none'), 'music-screen:none');
  });

  it('keeps prefixed catalog phrases on the existing matcher', () => {
    assert.equal(matchMusicVoice('music ocean'), 'music:ocean');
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

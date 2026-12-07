import { describe, expect, it, beforeEach } from 'vitest';
import { useRomplerStore } from '../romplerStore';

const sample = {
  name: 'test',
  channels: [[0, 1, -1]],
  sampleRate: 44100,
};

describe('romplerStore', () => {
  beforeEach(() => {
    useRomplerStore.getState().clear();
  });

  it('starts empty', () => {
    expect(useRomplerStore.getState().sample).toBeNull();
  });

  it('stores a sample', () => {
    useRomplerStore.getState().setSample(sample);
    expect(useRomplerStore.getState().sample?.channels).toEqual(sample.channels);
  });

  it('truncates the name to 8 characters on set', () => {
    useRomplerStore.getState().setSample({ ...sample, name: 'abcdefghij' });
    expect(useRomplerStore.getState().sample?.name).toBe('abcdefgh');
  });

  it('replaces channels while keeping metadata', () => {
    useRomplerStore.getState().setSample(sample);
    useRomplerStore.getState().setChannels([[0.25, -0.25], [0.1, -0.1]]);
    const current = useRomplerStore.getState().sample;
    expect(current?.channels).toEqual([[0.25, -0.25], [0.1, -0.1]]);
    expect(current?.name).toBe('test');
    expect(current?.sampleRate).toBe(44100);
  });

  it('ignores setChannels when there is no sample', () => {
    useRomplerStore.getState().setChannels([[1, 2, 3]]);
    expect(useRomplerStore.getState().sample).toBeNull();
  });

  it('renames the current sample, capped at 8 characters', () => {
    useRomplerStore.getState().setSample(sample);
    useRomplerStore.getState().setName('longname123');
    expect(useRomplerStore.getState().sample?.name).toBe('longname');
  });

  it('ignores renames when there is no sample', () => {
    useRomplerStore.getState().setName('nope');
    expect(useRomplerStore.getState().sample).toBeNull();
  });

  it('clears the sample', () => {
    useRomplerStore.getState().setSample(sample);
    useRomplerStore.getState().clear();
    expect(useRomplerStore.getState().sample).toBeNull();
  });
});

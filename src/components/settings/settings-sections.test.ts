import { describe, expect, it } from 'vitest';
import { sectionFromParam } from './settings-sections';

describe('sectionFromParam', () => {
  it('opens a section by its id', () => {
    expect(sectionFromParam('plugins')).toBe('plugins');
    expect(sectionFromParam('models')).toBe('models');
    expect(sectionFromParam('backups')).toBe('backups');
  });

  it('opens Get started by its id, so saved links to it still land there', () => {
    expect(sectionFromParam('get-started')).toBe('get-started');
  });

  it('follows ids that saved links and OAuth returns still carry', () => {
    expect(sectionFromParam('connectors')).toBe('plugins');
  });

  it('opens nothing for an unknown or missing value', () => {
    expect(sectionFromParam('integrations')).toBeNull();
    expect(sectionFromParam('nope')).toBeNull();
    expect(sectionFromParam('')).toBeNull();
    expect(sectionFromParam(null)).toBeNull();
    expect(sectionFromParam(undefined)).toBeNull();
  });
});

import type { Locale } from '@/lib/types';
import { en, type Dict } from './en';
import { id } from './id';

export type { Dict };

export const LOCALES: Locale[] = ['en', 'id'];

export const dictionaries: Record<Locale, Dict> = { en, id };

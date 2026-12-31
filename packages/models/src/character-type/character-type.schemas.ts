import { z } from 'zod';
import { CharacterType } from './character-type.constants';

export const characterTypeSchema = z.enum(CharacterType);

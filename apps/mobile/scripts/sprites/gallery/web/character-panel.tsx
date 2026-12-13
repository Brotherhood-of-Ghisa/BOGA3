import {
  ACCESSORIES, CHARACTER_SWATCHES, DEFAULT_SPRITE_CHARACTER, HAIR_STYLES, type SpriteCharacter,
} from '@/src/sprites/character';
import type { CharacterMaterial } from '@/src/sprites/palette';

import { Button, Choice, Row } from './controls';

const PARTS: readonly CharacterMaterial[] = ['hair', 'skin', 'top', 'bottoms', 'acc'];
const named = <T extends string>(values: readonly T[]) => values.map((value) => ({ value, label: value }));

/** Colours (a swatch or any colour), hair and accessory, as Settings → Sprites offers them. */
export function CharacterPanel({ character, onChange }: { character: SpriteCharacter; onChange: (next: SpriteCharacter) => void }) {
  return (
    <>
      {PARTS.map((part) => (
        <Row key={part} title={part === 'acc' ? 'accessory colour' : part}>
          {CHARACTER_SWATCHES[part].map(({ hex, name }) => (
            <Button id={`${part}-${hex}`} key={hex} onPress={() => onChange({ ...character, [part]: hex })} pressed={character[part] === hex}>
              <span className="swatch" style={{ background: hex }} />{name}
            </Button>
          ))}
          <input
            aria-label={`Custom ${part} colour`} data-testid={`${part}-custom`} type="color" value={character[part]}
            onChange={(event) => onChange({ ...character, [part]: event.target.value })}
          />
        </Row>
      ))}
      <Choice
        id="hair-style" label="Hair" options={named(HAIR_STYLES)} value={character.hairStyle}
        onChange={(hairStyle) => onChange({ ...character, hairStyle })}
      />
      <Choice
        id="accessory" label="Accessory" options={named(ACCESSORIES)} value={character.accessory}
        onChange={(accessory) => onChange({ ...character, accessory })}
      />
      <Button id="character-reset" onPress={() => onChange(DEFAULT_SPRITE_CHARACTER)}>Reset look</Button>
    </>
  );
}

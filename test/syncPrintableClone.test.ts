import { describe, expect, it } from 'vitest';
import { syncPrintableCloneState } from '../src/utils/syncPrintableClone';

describe('syncPrintableCloneState', () => {
    it('keeps what was entered, except passwords and hidden values', () => {
        const source = document.createElement('div');
        source.innerHTML = '<input type="text"><input type="password" value="old"><input type="hidden" value="private"><select><option selected>A</option><option>B</option></select>';
        const [text, password] = Array.from(source.querySelectorAll('input'));
        text.value = 'typed';
        password.value = 'dummy';
        source.querySelector('select')!.selectedIndex = 1;
        const target = source.cloneNode(true) as HTMLElement;

        syncPrintableCloneState(source, target);

        const printed = document.createElement('div');
        printed.innerHTML = target.innerHTML;
        expect(Array.from(printed.querySelectorAll('input'), (input) => input.value)).toEqual(['typed', '', '']);
        expect(source.querySelectorAll('input')[2].value).toBe('private');
        expect(printed.querySelector('select')!.value).toBe('B');
    });

    it('leaves out stored templates and keeps an empty dropdown empty', () => {
        const source = document.createElement('div');
        source.innerHTML = '<template><input type="hidden" value="secret"></template><select><option>First</option><option>Second</option></select><textarea></textarea>';
        source.querySelector('select')!.selectedIndex = -1;
        source.querySelector('textarea')!.value = 'typed';
        const target = source.cloneNode(true) as HTMLElement;
        syncPrintableCloneState(source, target);
        const secondTarget = target.cloneNode(true) as HTMLElement;
        syncPrintableCloneState(target, secondTarget);

        expect(secondTarget.innerHTML).not.toContain('secret');
        expect(source.innerHTML).toContain('secret');
        const printed = document.createElement('div');
        printed.innerHTML = secondTarget.innerHTML;
        expect(printed.querySelector('select')!.selectedOptions[0].text).toBe('');
        expect(printed.querySelector('textarea')!.value).toBe('typed');
    });
});

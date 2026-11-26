export const DISPLAY_NAME_ERROR = "Enter a display name with at least one visible character.";

export function isBlankDisplayName(value) {
    // Check without stripping joiners or other characters from legitimate names.
    // Braille blank looks like a space but is not Unicode whitespace.
    return value.replace(/[\p{White_Space}\p{Default_Ignorable_Code_Point}\p{Cc}\p{Cf}\u2800]/gu, "").length === 0;
}

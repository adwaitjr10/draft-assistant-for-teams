// Teams keeps an invisible character in an empty paragraph; trim() leaves some of these.
export function withoutInvisible(text: string): string {
  return text.replace(/\p{Default_Ignorable_Code_Point}/gu, "");
}

import { Language } from "../../../../types/task";

function starter(template: string) {
  return { code: template.replace("|", ""), cursor: template.indexOf("|") };
}

export const cppStarter = starter(`#include <iostream>

int main() {
    |
    return 0;
}`);

export const compiledStarters: Partial<Record<Language, ReturnType<typeof starter>>> = {
  [Language.JAVA]: starter(`public class Main {
    public static void main(String[] args) {
        |
    }
}`),
  [Language.CPP]: cppStarter,
};

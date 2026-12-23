# Mobile app: React Native, Expo, TypeScript

- Expo (managed workflow), TypeScript strict, Expo Router. Screens in `app/`, features in `src/features/<feature>/` with `components/`, `hooks/`, `api/`. A screen file only composes; a screen file is at most 150 lines.
- Navigation is typed (typed routes). No untyped route strings.
- Styling: one theme module with the design tokens (colors, spacing, radii, type) from the Design stage; components read from it. No hard-coded colors or font sizes in components. Support the system dark mode and text scaling.
- Follow the platform guidelines: Apple HIG on iOS, Material on Android. Touch targets at least 44 pt. Respect safe areas. Lists use `FlatList`, never `map` in a `ScrollView` for long lists.
- Every screen handles loading, empty, error and offline states. Network calls go through one API client with timeouts and typed responses (Zod).
- Accessibility: every touchable has `accessibilityRole` and a label; images have an `accessibilityLabel`; support screen readers and dynamic type.
- Secrets never ship in the app bundle. Tokens are kept in `expo-secure-store`.
- Tests: Jest (jest-expo) and React Native Testing Library for hooks and component states.
- Scripts: `start`, `lint`, `typecheck` (`tsc --noEmit`), `test`.

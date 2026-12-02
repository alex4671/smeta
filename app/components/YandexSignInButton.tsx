import { Button } from "@mantine/core";
import IconBrandYandex from "@tabler/icons-react/icons/IconBrandYandex";

/**
 * A plain link, not a form: the OAuth redirect leaves the app, and the
 * document's `form-action 'self'` policy blocks a form that redirects to
 * Yandex. The route loader does the state and cookie work.
 */
export function YandexSignInButton() {
  return (
    <Button
      component="a"
      href="/auth/yandex"
      variant="default"
      fullWidth
      leftSection={<IconBrandYandex size={18} aria-hidden />}
    >
      Продолжить с Яндексом
    </Button>
  );
}

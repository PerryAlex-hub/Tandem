import { useEffect, useState } from "react";
import { applyTheme, readTheme, type Theme } from "../../lib/session";
import { IconButton } from "../ui/primitives";
import { MoonIcon, SunIcon } from "../ui/icons";

/** Dark is the default for a coding tool; light is warm paper, not white. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<Theme>(readTheme);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  return (
    <IconButton
      label={theme === "dark" ? "Switch to light" : "Switch to dark"}
      onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
    >
      {theme === "dark" ? <SunIcon /> : <MoonIcon />}
    </IconButton>
  );
}

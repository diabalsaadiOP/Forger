import type { ButtonHTMLAttributes } from "react";

const variants = {
  primary: "bg-accent text-onaccent font-semibold",
  secondary: "border border-border2 bg-transparent text-text font-medium",
};

/** Class string for anything that should look like a Button, such as a Link. */
export function buttonClasses(variant: keyof typeof variants = "primary", extra = "") {
  return `inline-flex h-[38px] shrink-0 cursor-pointer items-center whitespace-nowrap rounded-md px-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${variants[variant]} ${extra}`;
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants };

export function Button({ variant = "primary", className = "", type = "button", ...props }: Props) {
  return (
    <button
      type={type}
      className={buttonClasses(variant, className)}
      {...props}
    />
  );
}

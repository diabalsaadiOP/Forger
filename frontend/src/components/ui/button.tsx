import type { ButtonHTMLAttributes } from "react";

const variants = {
  primary: "bg-accent text-onaccent font-semibold",
  secondary: "border border-border2 bg-transparent text-text font-medium",
};

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: keyof typeof variants };

export function Button({ variant = "primary", className = "", type = "button", ...props }: Props) {
  return (
    <button
      type={type}
      className={`h-[38px] shrink-0 cursor-pointer whitespace-nowrap rounded-md px-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${variants[variant]} ${className}`}
      {...props}
    />
  );
}

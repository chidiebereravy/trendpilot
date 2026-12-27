import Image from "next/image";

export default function TrendPilotLogo({
  isText = true,
  className = "",
  priority = false,
}) {
  const logo = isText
    ? {
        src: "/images/trendpilot-background-2.png",
        alt: "TrendPilot",
      }
    : {
        src: "/images/trendpilot-background-1.png",
        alt: "TrendPilot",
      };

  return (
    <Image
      src={logo.src}
      alt={logo.alt}
      width={100}
      height={80}
      priority={priority}
      sizes={isText ? "(max-width: 240px) 80px, 120px" : "48px"}
      className={`block h-auto w-full object-contain ${className}`}
    />
  );
}

import type { CardFields, CardTypeId } from "@cards/lib/cardTypes";
import { buildClassBanner, buildClassDivider, buildDomainBanner, buildDomainDivider } from "@cards/lib/domainAssets";
import { domainService } from "@cards/services/domainService";

export function applyDomainAssets(cardFields: CardFields, typeId: CardTypeId): CardFields {
  if (typeId !== "domain-card" && typeId !== "subclass") {
    return cardFields;
  }

  const primaryId = cardFields.domainPrimary || cardFields.dataDomain;
  const secondaryId = cardFields.domainSecondary || primaryId;
  const primaryTheme = domainService.getTheme(primaryId) ?? {
    id: primaryId || "",
    name: primaryId || "",
    color: "#6b7280",
    icon: null,
    source: "custom" as const,
  };
  const secondaryTheme = domainService.getTheme(secondaryId) ?? primaryTheme;

  const bannerImage =
    typeId === "domain-card"
      ? buildDomainBanner(primaryTheme)
      : buildClassBanner(primaryTheme, secondaryTheme);
  const dividerImage =
    typeId === "domain-card"
      ? buildDomainDivider(primaryTheme)
      : buildClassDivider(primaryTheme, secondaryTheme);

  const classSet = new Set(cardFields.customClasses.split(" ").filter(Boolean));
  if (typeId === "domain-card") {
    if (primaryTheme.id) classSet.add(primaryTheme.id);
    if (secondaryTheme.id) classSet.add(secondaryTheme.id);
  }

  return {
    ...cardFields,
    bannerImage,
    dividerImage,
    dataDomain: typeId === "domain-card" ? primaryTheme.id : cardFields.dataDomain,
    customClasses: Array.from(classSet).join(" "),
  };
}

import routeViewsLogo from "../../LICENSES/RouteViews.png";
import routeViewsText from "../../LICENSES/RouteViews.txt?raw";
import ripeLogo from "../../LICENSES/RIPE-NCC.png";
import ripeText from "../../LICENSES/RIPE-RIS.txt?raw";
import "./routingCredits.css";

export function routingCredits(ris: boolean, observations: boolean) {
  const list = [];
  if (ris)
    list.push({
      name: "RIPE NCC",
      label: "RIPE NCC · RIPE RIS",
      image: ripeLogo,
      url: "https://www.ripe.net/ris",
      terms:
        "https://www.ripe.net/analyse/internet-measurements/routing-information-service-ris/commercial-use/",
      credit: "RIPE NCC · Routing Information Service (RIS) · china46.txt",
      description: ripeText,
    });
  if (ris || observations)
    list.push({
      name: "RouteViews",
      label: "RouteViews · University of Oregon",
      image: routeViewsLogo,
      url: "https://www.routeviews.org/",
      terms: "https://www.routeviews.org/routeviews/licenses/",
      credit: routeViewsText.split("\n")[0],
      description: routeViewsText.slice(routeViewsText.indexOf("\n") + 1),
    });
  return list;
}

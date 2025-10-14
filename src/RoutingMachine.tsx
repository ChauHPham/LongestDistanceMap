import { useEffect } from 'react';
import { useMap } from 'react-leaflet';
import L from 'leaflet';
import 'leaflet-routing-machine';
import 'leaflet-routing-machine/dist/leaflet-routing-machine.css';

interface RoutingMachineProps {
  waypoints: Array<{ lat: number; lng: number; name?: string }>;
  mode?: "shortest" | "longest";
  travelMode?: "driving" | "walking" | "cycling" | "transit";
}

const RoutingMachine: React.FC<RoutingMachineProps> = ({ waypoints, mode = "shortest", travelMode = "driving" }) => {
  const map = useMap();

  useEffect(() => {
    if (!map || waypoints.length < 2) return;

    console.log("RoutingMachine: Creating routing control with waypoints:", waypoints, "mode:", mode, "travelMode:", travelMode);

    // Map travel modes to OSRM profiles
    const getProfile = (mode: string) => {
      switch (mode) {
        case "walking": return "foot";
        case "cycling": return "bike";
        case "transit": return "driving"; // Transit uses driving profile as fallback
        default: return "driving";
      }
    };

    const profile = getProfile(travelMode);
    let routingControl;

    if (mode === "longest") {
      // For longest route, create intermediate waypoints to make it more scenic/roundabout
      const start = waypoints[0];
      const end = waypoints[waypoints.length - 1];
      
      // Calculate midpoint and add some offset to create a detour
      const midLat = (start.lat + end.lat) / 2;
      const midLng = (start.lng + end.lng) / 2;
      
      // Create a detour point that's offset from the direct path
      const detourOffset = 0.1; // Adjust this to make the detour more/less dramatic
      const detourLat = midLat + detourOffset;
      const detourLng = midLng + detourOffset;
      
      // Create waypoints with detour
      const scenicWaypoints = [start, { lat: detourLat, lng: detourLng }, end];
      
      routingControl = L.Routing.control({
        waypoints: scenicWaypoints.map(({ lat, lng }) => L.latLng(lat, lng)),
        draggableWaypoints: false,
        addWaypoints: false,
        routeWhileDragging: false,
        show: false,
        createMarker: () => null,
        router: L.Routing.osrmv1({
          serviceUrl: 'https://router.project-osrm.org/route/v1',
          profile: profile
        }),
        lineOptions: {
          styles: [{
            color: travelMode === "walking" ? '#4ade80' : travelMode === "cycling" ? '#f59e0b' : travelMode === "transit" ? '#8b5cf6' : '#ff6b35', // Different colors for different modes
            weight: 4,
            opacity: 0.8
          }]
        }
      }).addTo(map);
    } else {
      // Standard shortest route
      routingControl = L.Routing.control({
        waypoints: waypoints.map(({ lat, lng }) => L.latLng(lat, lng)),
        draggableWaypoints: false,
        addWaypoints: false,
        routeWhileDragging: false,
        show: false,
        createMarker: () => null,
        router: L.Routing.osrmv1({
          serviceUrl: 'https://router.project-osrm.org/route/v1',
          profile: profile
        }),
        lineOptions: {
          styles: [{
            color: travelMode === "walking" ? '#22c55e' : travelMode === "cycling" ? '#eab308' : travelMode === "transit" ? '#a855f7' : '#1a73e8', // Different colors for different modes
            weight: 4,
            opacity: 0.8
          }]
        }
      }).addTo(map);
    }

    console.log("RoutingMachine: Added routing control to map");

    return () => {
      console.log("RoutingMachine: Removing routing control from map");
      try {
        if (map && routingControl) {
          map.removeControl(routingControl);
        }
      } catch (error) {
        console.warn("RoutingMachine: Error removing control, likely already removed", error);
      }
    };
  }, [map, waypoints, mode, travelMode]);

  return null;
};

// Export the RoutingMachine component with travel mode support
export default RoutingMachine;

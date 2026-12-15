/** @vitest-environment jsdom */
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { CameraImage, withRefreshToken } from "@/components/ui/camera-image";

describe("withRefreshToken", () => {
  it("returns original src when no token", () => {
    expect(withRefreshToken("https://etraffic.dgt.es/camarasEtraffic/1.jpg")).toBe(
      "https://etraffic.dgt.es/camarasEtraffic/1.jpg",
    );
  });

  it("adds cache-bust param only when token is provided", () => {
    const out = withRefreshToken("https://etraffic.dgt.es/camarasEtraffic/1.jpg", 123);
    expect(out).toContain("_r=123");
    expect(out).toContain("https://etraffic.dgt.es/camarasEtraffic/1.jpg");
  });
});

describe("CameraImage", () => {
  it("shows placeholder when there is no image url", () => {
    render(<CameraImage src={null} alt="cam" live />);
    expect(screen.getByText("Imagen no disponible")).toBeInTheDocument();
  });

  it("shows loading then ready when image loads", () => {
    const onStatus = vi.fn();
    render(
      <CameraImage
        src="https://etraffic.dgt.es/camarasEtraffic/1.jpg"
        alt="cam"
        live
        onStatusChange={onStatus}
      />,
    );
    expect(screen.getByText("Cargando imagen…")).toBeInTheDocument();
    const img = screen.getByRole("img", { name: "cam" }) as HTMLImageElement;
    fireEvent.load(img);
    expect(screen.queryByText("Cargando imagen…")).not.toBeInTheDocument();
    expect(onStatus).toHaveBeenCalledWith("loading");
    expect(onStatus).toHaveBeenCalledWith("ready");
  });

  it("shows error fallback and reports error when image fails", () => {
    const onStatus = vi.fn();
    render(
      <CameraImage
        src="https://etraffic.dgt.es/camarasEtraffic/1.jpg"
        alt="cam"
        live
        onStatusChange={onStatus}
      />,
    );
    const img = screen.getByRole("img", { name: "cam" });
    fireEvent.error(img);
    expect(screen.getByText("Imagen no disponible")).toBeInTheDocument();
    expect(onStatus).toHaveBeenCalledWith("error");
  });

  it("recovers after error when refresh token changes", () => {
    const { rerender } = render(
      <CameraImage
        src="https://etraffic.dgt.es/camarasEtraffic/1.jpg"
        alt="cam"
        live
        refreshToken={0}
      />,
    );
    const img1 = screen.getByRole("img", { name: "cam" });
    fireEvent.error(img1);
    expect(screen.getByText("Imagen no disponible")).toBeInTheDocument();

    rerender(
      <CameraImage
        src="https://etraffic.dgt.es/camarasEtraffic/1.jpg"
        alt="cam"
        live
        refreshToken={1}
      />,
    );
    const img2 = screen.getByRole("img", { name: "cam" }) as HTMLImageElement;
    expect(img2.getAttribute("src")).toContain("_r=1");
    fireEvent.load(img2);
    expect(screen.queryByText("Imagen no disponible")).not.toBeInTheDocument();
  });
});

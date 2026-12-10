import { Link } from "@tanstack/react-router";
import { Wordmark } from "../components/shell/Wordmark";
import { Label } from "../components/ui/primitives";
import "./room.css";

export function NotFoundPage() {
  return (
    <div className="gate dotgrid">
      <div className="gate__card">
        <div className="gate__head hair-b">
          <Wordmark />
        </div>
        <div className="gate__body">
          <Label>404</Label>
          <h1 className="gate__title">Nothing here</h1>
          <p className="gate__body-text">
            That address does not match a room. Room links look like <code>/r/ABC234</code>.
          </p>
          <p className="gate__body-text">
            <Link to="/">Back to start</Link>
          </p>
        </div>
      </div>
    </div>
  );
}

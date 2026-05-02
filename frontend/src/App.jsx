import React from 'react';
import { BrowserRouter, Routes, Route, NavLink, useNavigate } from 'react-router-dom';
import { Activity, AlertTriangle, BarChart2, Settings, Zap } from 'lucide-react';
import Dashboard from './pages/Dashboard';
import IncidentDetail from './pages/IncidentDetail';
import RcaForm from './pages/RcaForm';
import './styles/app.css';

function Layout({ children }) {
  return (
    <div className="app-layout">
      <nav className="sidebar">
        <div className="sidebar-logo">
          <Zap size={20} className="logo-icon" />
          <span className="logo-text">IMS</span>
        </div>
        <div className="sidebar-nav">
          <NavLink to="/" end className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <Activity size={16} /> Dashboard
          </NavLink>
          <NavLink to="/incidents" className={({ isActive }) => `nav-item ${isActive ? 'active' : ''}`}>
            <AlertTriangle size={16} /> Incidents
          </NavLink>
        </div>
        <div className="sidebar-footer">
          <span className="version-tag">v1.0.0</span>
        </div>
      </nav>
      <main className="main-content">{children}</main>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <Layout>
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/incidents" element={<Dashboard />} />
          <Route path="/incidents/:id" element={<IncidentDetail />} />
          <Route path="/incidents/:id/rca" element={<RcaForm />} />
        </Routes>
      </Layout>
    </BrowserRouter>
  );
}

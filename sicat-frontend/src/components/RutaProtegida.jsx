import { Navigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import LoadingPage from './LoadingPage/loadingPage.jsx';

function RutaProtegida({ children, rolesPermitidos, departamentosPermitidos }) {
  const { usuario, cargando } = useAuth();

  if (cargando) return (
    <LoadingPage />
  );

  if (!usuario) return <Navigate to="/Login" replace />;

  if (rolesPermitidos && !rolesPermitidos.includes(usuario.rol)){
    return <Navigate to="/404" replace />;
  }

  if (
    departamentosPermitidos &&
    !departamentosPermitidos.includes(Number(usuario.id_departamento))
  ) {
    return <Navigate to="/404" replace />;
  }

  return children;
}

export default RutaProtegida;
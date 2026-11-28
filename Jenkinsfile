pipeline {

    agent any

    environment {
        DOCKER_ID = 'pwnnanaware'

        BACKEND  = "${DOCKER_ID}/aqi-backend"
        FRONTEND = "${DOCKER_ID}/aqi-frontend"
    }

    stages {

        // =================================
        // 1. CHECKOUT
        // =================================

        stage('Checkout') {
            steps {
                git branch: 'main',
                    url: 'https://github.com/PWN-N/AQI_Monitoring_Server.git'
            }
        }

        // =================================
        // 2. TEST
        // =================================

        /* stage('Test') {
            steps {
                echo 'Testing Backend'

                sh '''
                    docker run --rm \
                    --volumes-from "$(hostname)" \
                    -w "$WORKSPACE" \
                    node:22-alpine \
                    sh -c "npm ci && npm test"
                '''

                echo 'Testing Frontend'

                sh '''
                    docker run --rm \
                    --volumes-from "$(hostname)" \
                    -w "$WORKSPACE/dashboard" \
                    node:22-alpine \
                    sh -c "npm ci && npm test"
                '''
            }
        } */

        // =================================
        // 3. BUILD
        // =================================

        stage('Build') {
            steps {
                echo 'Building backend Docker image'

                sh 'docker build -t $BACKEND:$BUILD_NUMBER -f Dockerfile .'

                echo 'Building frontend Docker image'

                sh 'docker build -t $FRONTEND:$BUILD_NUMBER -f dashboard/Dockerfile ./dashboard'
            }
        }

        // =================================
        // 4. PUSH
        // =================================

        stage('Push') {
            steps {
                withCredentials([
                    usernamePassword(
                        credentialsId: 'dockerhub-credentials',
                        usernameVariable: 'DOCKER_USERNAME',
                        passwordVariable: 'DOCKER_PASSWORD'
                    )
                ]) {

                    sh 'echo $DOCKER_PASSWORD | docker login -u $DOCKER_USERNAME --password-stdin'

                    sh 'docker push $BACKEND:$BUILD_NUMBER'

                    sh 'docker push $FRONTEND:$BUILD_NUMBER'

                    sh 'docker logout'
                }
            }
        }
    }
}
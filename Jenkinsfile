pipeline {

    // =================================
    // PIPELINE CONFIGURATION
    // =================================

    agent any

    // =================================
    // ENVIRONMENT VARIABLES
    // =================================

    environment {
        DOCKER_ID = 'pwnnanaware'

        BACKEND  = "${DOCKER_ID}/aqi-backend"
        FRONTEND = "${DOCKER_ID}/aqi-frontend"

        EC2_HOST = '54.66.70.83'
        EC2_USER = 'ubuntu'
        EC2_DIR  = '/home/ubuntu/aqi-deployment'
    }

    stages {

        // =================================
        // 1. CHECKOUT
        // Pull source code from GitHub
        // =================================

        stage('Checkout') {
            steps {
                git branch: 'main',
                    url: 'https://github.com/PWN-N/AQI_Monitoring_Server.git'
            }
        }

        // =================================
        // 2. BUILD
        // Build backend and frontend images
        // =================================

        stage('Build') {
            steps {

                echo 'Building backend Docker image'

                sh '''
                    docker build \
                    -t $BACKEND:$BUILD_NUMBER \
                    -t $BACKEND:latest \
                    -f Dockerfile .
                '''

                echo 'Building frontend Docker image'

                sh '''
                    docker build \
                    -t $FRONTEND:$BUILD_NUMBER \
                    -t $FRONTEND:latest \
                    -f dashboard/Dockerfile ./dashboard
                '''
            }
        }

        // =================================
        // 3. PUSH
        // Push Docker images to Docker Hub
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

                    sh '''
                        set +x

                        echo "$DOCKER_PASSWORD" |
                        docker login -u "$DOCKER_USERNAME" --password-stdin

                        docker push $BACKEND:$BUILD_NUMBER
                        docker push $BACKEND:latest

                        docker push $FRONTEND:$BUILD_NUMBER
                        docker push $FRONTEND:latest

                        docker logout
                    '''
                }
            }
        }

        // =================================
        // 4. TEST EC2 SSH
        // Verify Jenkins can connect to EC2
        // =================================

        stage('Test EC2 SSH') {
            steps {

                sshagent(credentials: ['ec2-ssh-key']) {

                    sh '''
                        ssh -o StrictHostKeyChecking=accept-new \
                        $EC2_USER@$EC2_HOST \
                        "echo 'Jenkins connected to AQI EC2 successfully'"
                    '''
                }
            }
        }
    }
}